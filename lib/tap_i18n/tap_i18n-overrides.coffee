# Only resource writes touch these per-domain rules. Translators continue
# to read ordinary resources, including their existing fallback chain.
dictionary = -> Object.create(null)
owns = (object, key) -> Object.prototype.hasOwnProperty.call(object, key)
missing = {}
slot = (bucket, key) -> if bucket? and owns(bucket, key) then bucket[key] else missing
tagPattern = new RegExp("^#{share.constants.language_tag_pattern}$")

checkName = (name) ->
  if typeof name != "string" or not name.trim() or name == "prototype" or owns(Object.prototype, name)
    throw new TypeError("Invalid translation override identifier")

checkKey = (key) ->
  checkName(key)
  for separator in [TAPi18next.options.keyseparator, TAPi18next.options.nsseparator]
    if separator and key.indexOf(separator) != -1
      throw new TypeError("Expected a flat translation key: #{key}")
  return

checkMap = (map) ->
  unless map? and typeof map == "object" and Object.getPrototypeOf(map) in [null, Object.prototype]
    throw new TypeError("Expected a translation map")

# Copy strings into private dictionaries. Callers retain ownership of their input.
copyRules = (kind, data) ->
  checkMap(data)
  values = dictionary()
  if kind == "aliases"
    for own key, target of data
      checkKey(key)
      checkKey(target)
      values[key] = target
  else
    for own tag, translations of data
      unless tagPattern.test(tag)
        throw new TypeError("Invalid translation override language: #{tag}")
      checkMap(translations)
      for own key, value of translations
        checkKey(key)
        unless typeof value == "string"
          throw new TypeError("Expected a translation string for #{key}")
        values[tag] ?= dictionary()
        values[tag][key] = value
  values

# Build the proposed ownership table before touching any resources. Aliases
# reserve their sources even in languages that have not been downloaded yet.
compileRules = (groups, domain) ->
  aliases = dictionary()
  literals = dictionary()
  conflict = (key, first, second, tag = "*") ->
    throw new Error("Conflicting translation override for #{domain}:#{key} [#{tag}] in groups #{first.group} and #{second.group}")
  for entry in groups when entry.kind == "aliases"
    for own key of entry.values
      conflict(key, aliases[key], entry) if owns(aliases, key)
      aliases[key] = entry
  for own key, entry of aliases
    target = entry.values[key]
    conflict(target, aliases[target], entry) if owns(aliases, target)
  for entry in groups when entry.kind == "literals"
    for own tag, translations of entry.values
      literals[tag] ?= dictionary()
      for own key of translations
        owner = aliases[key] or literals[tag][key]
        conflict(key, owner, entry, tag) if owner?
        literals[tag][key] = entry
  {groups, aliases, literals}

writeSlot = (bucket, key, value) ->
  return false if slot(bucket, key) == value
  if value == missing
    delete bucket[key]
  else
    bucket[key] = value
  true

# Restore released keys before reading targets. A target may itself have a
# literal override, but never an alias. Save only the slots we actually cover.
reconcile = (state, tag, bucket, incoming) ->
  originals = state.originals[tag] or dictionary()
  literals = state.literals[tag]
  changed = false
  for own key, base of originals
    if incoming? and owns(incoming, key) and incoming[key] != undefined
      originals[key] = bucket[key]
    unless literals?[key]? or owns(state.aliases, key)
      changed = true if writeSlot(bucket, key, base)
      delete originals[key]

  cover = (key, value) ->
    unless owns(originals, key)
      originals[key] = slot(bucket, key)
    changed = true if writeSlot(bucket, key, value)

  if literals?
    for own key, entry of literals
      cover(key, entry.values[tag][key])
  for own key, entry of state.aliases
    value = slot(bucket, entry.values[key])
    if typeof value == "string"
      cover(key, value)
    else if owns(originals, key)
      changed = true if writeSlot(bucket, key, originals[key])
      delete originals[key]

  if Object.keys(originals).length
    state.originals[tag] = originals
  else
    delete state.originals[tag]
  changed

notify = (instance) ->
  if Meteor.isClient
    instance._language_changed_tracker.changed()
    for own tag, dependency of instance._languageSpecificTranslatorsTrackers
      dependency.changed()
  return

replace = (instance, group, namespace, kind, data) ->
  checkName(group)
  namespace ?= instance.project_translations_domain
  checkName(namespace)
  domain = instance._getPackageDomain(namespace)
  checkName(domain)
  previous = instance._overrideDomains[domain]
  groups = (entry for entry in previous?.groups or [] when entry.group != group or (kind and entry.kind != kind))
  if kind
    values = copyRules(kind, data)
    groups.push({group, kind, values}) if Object.keys(values).length
  return false unless previous? or groups.length

  next = compileRules(groups, domain)
  next.originals = previous?.originals or dictionary()
  next.created = previous?.created or dictionary()
  store = TAPi18next.options.resStore
  tags = dictionary()
  # Only a new alias map needs to discover targets in existing languages.
  if kind == "aliases"
    for own tag of store
      tags[tag] = true
  for own tag of next.originals
    tags[tag] = true
  for own tag of next.literals
    tags[tag] = true

  changed = false
  for own tag of tags
    if next.literals[tag]?
      unless owns(store, tag)
        instance._overrideLanguages[tag] = store[tag] = {}
      unless owns(store[tag], domain)
        next.created[tag] = store[tag][domain] = {}
    bucket = store[tag]?[domain]
    continue unless bucket?
    changed = true if reconcile(next, tag, bucket)
    # Only remove empty containers created by this API. Even a subsequent
    # empty file registration makes a container permanent.
    if next.created[tag]? and not next.originals[tag]?
      if next.created[tag] == bucket and not Object.keys(bucket).length
        delete store[tag][domain]
      delete next.created[tag]
      if instance._overrideLanguages[tag] == store[tag] and not Object.keys(store[tag]).length
        delete store[tag]
        delete instance._overrideLanguages[tag]

  if groups.length
    instance._overrideDomains[domain] = next
  else
    delete instance._overrideDomains[domain]
  notify(instance) if changed
  changed

_.extend share.TAPi18nClass.prototype,
  setTranslationOverrides: (group, translations, namespace) ->
    replace(@, group, namespace, "literals", translations)

  setTranslationAliases: (group, aliases, namespace) ->
    replace(@, group, namespace, "aliases", aliases)

  clearTranslationOverrides: (group, namespace) ->
    replace(@, group, namespace, null)

  addResourceBundle: (tag, package_name, translations) ->
    domain = @_getPackageDomain(package_name)
    delete @_overrideLanguages[tag]
    state = @_overrideDomains[domain]
    unless state?
      return TAPi18next.addResourceBundle(tag, domain, translations)

    delete state.created[tag]
    store = TAPi18next.options.resStore
    if Meteor.isClient
      before = dictionary()
      for own key of state.aliases
        before[key] = slot(store[tag]?[domain], key)

    # Preserve the engine's normal merge and the caller's file dictionary.
    # Compare alias sources across the whole write, never the intermediate
    # resources. Tracker coalesces reruns with ordinary load notifications.
    result = TAPi18next.addResourceBundle(tag, domain, translations)
    bucket = store[tag][domain]
    reconcile(state, tag, bucket, translations)
    if before?
      for own key, value of before
        if slot(bucket, key) != value
          notify(@)
          break
    result
