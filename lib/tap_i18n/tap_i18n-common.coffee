# Package-private constructor; TAPi18n names only the exported instance.
share.TAPi18nClass = ->
  EventEmitter.call @

  for own name, value of share.constants
    Object.defineProperty @, name,
      value: value
      enumerable: true

  @_fallback_language = @fallback_language

  @_language_changed_tracker = new Tracker.Dependency

  @_languages_cache = null
  @_language_tag_cache = null

  @_loaded_languages = [@fallback_language] # stores the loaded languages, the fallback language is loaded automatically

  @conf = null # If conf isn't null we assume that tap:i18n is enabled for the project.
             # We assume conf is valid, we sterilize and validate it during the build process.

  @packages = {} # Stores the packages' package-tap.i18n jsons

  @languages_names = {} # Stores languages that we've found languages files for in the project dir.
                                      # format:
                                      # {
                                      #    lang_tag: [lang_name_in_english, lang_name_in_local_language]
                                      # }

  @translations = {} # Stores the packages/project translations - Server side only
                   # fallback_language translations are not stored here


  if Meteor.isClient
    @_languages_catalog_dependency = new Tracker.Dependency

    Session.set @_loaded_lang_session_key, null

    @_languageSpecificTranslators = {}
    @_languageSpecificTranslatorsTrackers = {}
    @_languageSpecificTranslatorsLoading = Object.create(null)
    @_languageDownloads = Object.create(null)

  if Meteor.isServer
    @server_translators = {}
    @_pendingServerLanguages = Object.create(null)

    Meteor.startup =>
      # If tap-i18n is enabled for that project
      if @_enabled()
        @_registerHTTPMethod()

  @__ = @_getPackageI18nextProxy(@project_translations_domain)

  TAPi18next.setLng @fallback_language

  return @

Util.inherits share.TAPi18nClass, EventEmitter

_.extend share.TAPi18nClass.prototype,
  _loaded_lang_session_key: "TAPi18n::loaded_lang"

  _enable: (conf) ->
    # tap:i18n gets enabled for a project once a conf file is set for it.
    # It can be either a conf object that was set by project-tap.i18n file or
    # a default conf, which is being added if the project has lang files
    # (*.i18n.json) but not project-tap.i18n
    @conf = conf
    @invalidateLanguagesCache()

    @._onceEnabled()

  _onceEnabled: () ->
    # The arch specific code can use this for procedures that should be performed once
    # tap:i18n gets enabled (project conf file is being set)
    return

  _enabled: ->
    # read the comment of @conf
    @conf?

  _getPackageDomain: (package_name) ->
    package_name.replace(/:/g, "-")

  addResourceBundle: (lang_tag, package_name, translations) ->
    TAPi18next.addResourceBundle(lang_tag, @_getPackageDomain(package_name), translations)

  _getSpecificLangTranslator: (lang) ->
    current_lang = TAPi18next.lng()

    translator = null
    TAPi18next.setLng lang, {fixLng: true}, (lang_translator) =>
      translator = lang_translator

    # Restore i18next lang that had been changed in the process of generating
    # lang specific translator
    TAPi18next.setLng current_lang

    return translator

  _getProjectLanguages: () ->
    # Return an array of languages available for the current project
    if @._enabled()
      if _.isArray @.conf.supported_languages
        return _.union([@._fallback_language], @.conf.supported_languages)
      else
        # If supported_languages is null, all the languages we found
        # translations files to in the project level are considered supported.
        # We use the @.languages_names array to tell which languages we found
        # since for every i18n.json file we found in the project level we add
        # an entry for its language to @.languages_names in the build process.
        #
        # We also know for certain that when tap-i18n is enabled the fallback
        # lang is in @.languages_names
        return _.keys @.languages_names
    else
      return [@._fallback_language]

  getLanguages: ->
    if not @._enabled()
      return null

    languages = {}
    for lang_tag in @._getProjectLanguages()
      languages[lang_tag] =
        name: @.languages_names[lang_tag][1]
        en: @.languages_names[lang_tag][0]

    languages

  getLanguagesCached: ->
    # Depend even on cache hits and while disabled. Selection and translation
    # updates use their own dependencies; only catalog invalidation reruns this.
    @_languages_catalog_dependency?.depend()

    if not @_enabled()
      return null

    if not @_languages_cache?
      # A dictionary without inherited keys preserves registered identifiers.
      # Freeze only new records, never the application's mutable metadata.
      languages = Object.create(null)
      for lang_tag in @_getProjectLanguages()
        names = @languages_names[lang_tag]
        if typeof names?[0] != "string" or typeof names?[1] != "string"
          throw new TypeError "getLanguagesCached requires string language names for #{lang_tag}"

        languages[lang_tag] = Object.freeze
          name: names[1]
          en: names[0]

      # Publish only a complete snapshot. A failed build must not poison the cache.
      @_languages_cache = Object.freeze(languages)

    # This is a shared reference, with no copying or scanning on cache hits.
    return @_languages_cache

  getCanonicalLanguageTag: (lang_tag) ->
    # Return a supported, registered tag for case-varied external input, or
    # undefined for non-string, unsupported or disabled input. Exact spelling
    # wins; otherwise use the first registered case-insensitive match. This
    # returns only a string and never rewrites identifiers or resolves aliases.
    if not _.isString(lang_tag)
      return undefined

    # Track every string lookup, including warm, missing and disabled reads.
    @_languages_catalog_dependency?.depend()
    if not @_enabled()
      return undefined

    if not @_language_tag_cache?
      exact = Object.create(null)
      folded = Object.create(null)
      # Display-name metadata is not needed and may still be loading.
      for registered_tag in @_getProjectLanguages()
        exact[registered_tag] = registered_tag
        folded[registered_tag.toLowerCase()] ?= registered_tag
      @_language_tag_cache = {exact, folded}

    # Warm reads are O(1) in language count, plus O(input length) to lowercase.
    return @_language_tag_cache.exact[lang_tag] ? @_language_tag_cache.folded[lang_tag.toLowerCase()]

  invalidateLanguagesCache: ->
    # Call after direct writes to languages_names or conf.supported_languages.
    # Existing snapshots stay unchanged; the next getter builds their replacement.
    @_languages_cache = null
    @_language_tag_cache = null
    @_languages_catalog_dependency?.changed()
    return

  _resolveLanguageOption: (options) ->
    # A fixed translator still honors options.lng. Resolve that independent
    # lookup too, without changing precedence or the caller's options object.
    # Resource-only exact keys remain valid even outside the project catalog.
    if not options?.lng? or Object.prototype.hasOwnProperty.call(TAPi18next.options.resStore or {}, options.lng)
      return options

    resolved_tag = @getCanonicalLanguageTag(options.lng)
    if resolved_tag? and resolved_tag != options.lng
      return _.extend({}, options, {lng: resolved_tag})

    return options

  _cdn: (path) -> path
  setCdnCb: (cb) ->
    @_cdn = cb
    return

  # Use the same precedence for client files, fallback files, and server
  # registration. Keep the file-only HTTP dictionary free of runtime edits.
  _loadFileBundle: (tag, namespace, keys) ->
    runtime = @_loadTranslations_cache[tag]?[namespace]
    if runtime?
      keys = _.extend({}, keys, runtime)
    @addResourceBundle(tag, namespace, keys)

  _loadLangFileObject: (language_tag, data) ->
    for package_name, package_keys of data
      @_loadFileBundle(language_tag, package_name, package_keys)

  _loadTranslations_cache: {}
  loadTranslations: (translations, namespace) ->
    namespace ?= @project_translations_domain

    for language_tag, translation_keys of translations
      if not @_loadTranslations_cache[language_tag]?
        @_loadTranslations_cache[language_tag] = {}

      if not @_loadTranslations_cache[language_tag][namespace]?
        @_loadTranslations_cache[language_tag][namespace] = {}

      _.extend(@_loadTranslations_cache[language_tag][namespace], translation_keys)

      @addResourceBundle(language_tag, namespace, translation_keys)

      if Meteor.isClient and @getLanguage() == language_tag
        # Retranslate if session language updated
        @_language_changed_tracker.changed()
