import {expect} from 'chai';
import {TAPi18n, TAPi18next} from 'meteor/tap:i18n';

describe('TAPi18n - package resources before project enablement', function () {
  const tag = 'xy';
  const namespaces = ['tap-test-pending-a', 'tap-test-pending-b', 'tap-test-later'];
  let previous;

  beforeEach(function () {
    previous = {
      conf: TAPi18n.conf,
      names: TAPi18n.languages_names,
      translations: TAPi18n.translations[tag],
      translator: TAPi18n.server_translators[tag]
    };
    TAPi18n.conf = null;
    TAPi18n.languages_names = {en: ['English', 'English']};
    TAPi18n.translations[tag] = {
      [namespaces[0]]: {message: 'Pending package A'},
      [namespaces[1]]: {message: 'Pending package B'}
    };
    delete TAPi18n.server_translators[tag];

    // Follow generated-file order: packages load while disabled; an English
    // project file enables translation; a later project file discovers xy.
    TAPi18n._registerServerTranslator(tag, namespaces[0]);
    TAPi18n._registerServerTranslator(tag, namespaces[1]);
    TAPi18n._enable({});
    TAPi18n.languages_names[tag] = [tag, tag];
    TAPi18n.translations[tag][namespaces[2]] = {message: 'Later project file'};
    TAPi18n._registerServerTranslator(tag, namespaces[2]);
  });

  afterEach(function () {
    TAPi18n.conf = previous.conf;
    TAPi18n.languages_names = previous.names;
    TAPi18n.invalidateLanguagesCache();
    if (previous.translations === undefined) delete TAPi18n.translations[tag];
    else TAPi18n.translations[tag] = previous.translations;
    if (previous.translator === undefined) delete TAPi18n.server_translators[tag];
    else TAPi18n.server_translators[tag] = previous.translator;
    namespaces.forEach(namespace => TAPi18next.removeResourceBundle(tag, namespace));
  });

  function translate(namespace) {
    return TAPi18n._getPackageI18nextProxy(namespace)('message', {}, tag);
  }

  it('makes every pending namespace available when the language is discovered', function () {
    expect(translate(namespaces[0])).to.equal('Pending package A');
    expect(translate(namespaces[1])).to.equal('Pending package B');
    expect(translate(namespaces[2])).to.equal('Later project file');
  });

  it('honors a runtime value installed before the first translator is available', function () {
    const namespace = namespaces[0];
    const cache = TAPi18n._loadTranslations_cache;
    const previous = cache[tag];
    cache[tag] = {};
    try {
      TAPi18n.conf = null;
      delete TAPi18n.server_translators[tag];
      TAPi18next.removeResourceBundle(tag, namespace);
      TAPi18n.loadTranslations({[tag]: {message: 'Early runtime'}}, namespace);
      TAPi18n._enable({});
      expect(translate(namespace)).to.equal('Early runtime');
      expect(TAPi18n.translations[tag][namespace].message).to.equal('Pending package A');
    } finally {
      if (previous) cache[tag] = previous;
      else delete cache[tag];
    }
  });

  it('retains runtime priority across later files and repeated enablement', function () {
    const namespace = namespaces[0];
    const previous = TAPi18n._loadTranslations_cache[tag];
    TAPi18n._loadTranslations_cache[tag] = {};
    try {
      TAPi18n.loadTranslations({[tag]: {message: 'Runtime'}}, namespace);
      TAPi18n.translations[tag][namespace].other = 'New file';
      TAPi18n._registerServerTranslator(tag, namespace);
      expect(translate(namespace)).to.equal('Runtime');
      TAPi18n._enable({});
      expect(translate(namespace)).to.equal('Runtime');
      expect(TAPi18n._getPackageI18nextProxy(namespace)('other', {}, tag)).to.equal('New file');
      expect(TAPi18n.translations[tag][namespace].message).to.equal('Pending package A');
    } finally {
      if (previous) TAPi18n._loadTranslations_cache[tag] = previous;
      else delete TAPi18n._loadTranslations_cache[tag];
    }
  });

  it('merges each new file once across repeated enablement and retains the full dictionary', function () {
    const namespace = namespaces[0];
    const original = TAPi18n.addResourceBundle;
    const sizes = [];
    TAPi18n.addResourceBundle = function (language, ns, values) {
      if (language === tag) sizes.push(Object.keys(values).length);
      return original.call(this, language, ns, values);
    };
    try {
      for (let index = 0; index < 100; index++) {
        const delta = {['key' + index]: String(index)};
        Object.assign(TAPi18n.translations[tag][namespace], delta);
        TAPi18n._registerServerTranslator(tag, namespace, delta);
        TAPi18n._enable({});
      }
      expect(sizes).to.deep.equal(Array(100).fill(1));
      const read = TAPi18n._getPackageI18nextProxy(namespace);
      expect(read('key0', {}, tag)).to.equal('0');
      expect(read('key99', {}, tag)).to.equal('99');
      expect(Object.keys(TAPi18n.translations[tag][namespace])).to.have.length(101);
      expect(translate(namespaces[1])).to.equal('Pending package B');
    } finally {
      delete TAPi18n.addResourceBundle;
    }
  });

  it('preserves runtime priority across duplicate keys and mixed compiler generations', function () {
    const namespace = namespaces[0];
    const resource = TAPi18n.translations[tag][namespace];
    const cache = TAPi18n._loadTranslations_cache;
    const previous = cache[tag];
    cache[tag] = {};
    try {
      TAPi18n.loadTranslations({[tag]: {message: 'Runtime'}}, namespace);
      const read = TAPi18n._getPackageI18nextProxy(namespace);
      for (const value of ['first', 'last']) {
        const delta = {message: value, other: value};
        Object.assign(resource, delta);
        TAPi18n._registerServerTranslator(tag, namespace, delta);
        expect(translate(namespace)).to.equal('Runtime');
        expect(read('other', {}, tag)).to.equal(value);
        expect(resource.message).to.equal(value);
      }
      resource.other = 'old compiler';
      TAPi18n._registerServerTranslator(tag, namespace);
      expect(read('other', {}, tag)).to.equal('old compiler');
      expect(translate(namespace)).to.equal('Runtime');
    } finally {
      if (previous) cache[tag] = previous;
      else delete cache[tag];
    }
  });

  it('retries all namespaces after an interrupted first activation', function () {
    delete TAPi18n.server_translators[tag];
    TAPi18next.removeResourceBundle(tag, namespaces[1]);
    const original = TAPi18n.addResourceBundle;
    TAPi18n.addResourceBundle = function (language, namespace, keys) {
      if (language === tag && namespace === namespaces[1]) throw new Error('interrupted');
      return original.call(this, language, namespace, keys);
    };
    try {
      expect(() => TAPi18n._enable({})).to.throw('interrupted');
    } finally {
      delete TAPi18n.addResourceBundle;
    }
    TAPi18n._enable({});
    expect(translate(namespaces[1])).to.equal('Pending package B');
  });

  it('catches up if files arrive while an existing translator is disabled', function () {
    const namespace = namespaces[0];
    TAPi18n.conf = null;
    const delta = {message: 'While disabled'};
    Object.assign(TAPi18n.translations[tag][namespace], delta);
    TAPi18n._registerServerTranslator(tag, namespace, delta);
    TAPi18n._enable({});
    expect(translate(namespace)).to.equal('While disabled');
    expect(translate(namespaces[1])).to.equal('Pending package B');
  });

  it('applies later files without losing other namespaces', function () {
    TAPi18n.translations[tag][namespaces[0]].message = 'Updated package A';
    TAPi18n._registerServerTranslator(tag, namespaces[0]);
    expect(translate(namespaces[0])).to.equal('Updated package A');
    expect(translate(namespaces[1])).to.equal('Pending package B');
    expect(translate(namespaces[2])).to.equal('Later project file');
  });
});
