import {expect} from 'chai';
import {Meteor} from 'meteor/meteor';
import {TAPi18n, TAPi18next} from 'meteor/tap:i18n';

// Opt-in measurements: correctness is asserted, elapsed time is never a gate.
if ((Meteor.settings.public || {}).tapI18nBenchmark) describe('TAPi18n - catalog benchmark', function () {
  this.timeout(30000);
  it('measures fresh copies and warm shared reads at several catalog sizes', function () {
    const previous = {conf: TAPi18n.conf, names: TAPi18n.languages_names};
    const iterations = 50000;
    const now = Meteor.isServer
      ? () => Number(process.hrtime.bigint()) / 1e6
      : () => performance.now();
    let consumed = 0;
    function measure(getter) {
      const started = now();
      for (let index = 0; index < iterations; index++) consumed += getter().en.name.length;
      return (now() - started) * 1000 / iterations;
    }
    const median = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
    try {
      const results = [];
      for (const size of [4, 64, 256]) {
        TAPi18n.conf = {supported_languages: null};
        TAPi18n.languages_names = {en: ['English', 'English']};
        for (let index = 1; index < size; index++) {
          TAPi18n.languages_names['x-' + index] = ['English name ' + index, 'Local name ' + index];
        }
        TAPi18n.invalidateLanguagesCache();
        const snapshot = TAPi18n.getLanguagesCached();
        expect(snapshot).to.deep.equal(TAPi18n.getLanguages());
        const fresh = () => TAPi18n.getLanguages();
        const cached = () => TAPi18n.getLanguagesCached();
        for (let index = 0; index < 1000; index++) { fresh(); cached(); }
        const copies = [], hits = [];
        // Alternate sample order to reduce warmup/order effects.
        for (let index = 0; index < 5; index++) {
          if (index % 2) { hits.push(measure(cached)); copies.push(measure(fresh)); }
          else { copies.push(measure(fresh)); hits.push(measure(cached)); }
        }
        expect(cached()).to.equal(snapshot);
        results.push({languages: size, iterations, samples: 5,
          freshMicroseconds: median(copies), cachedMicroseconds: median(hits)});
      }
      expect(consumed).to.be.greaterThan(0);
      console.log(JSON.stringify({tapI18nBenchmark: Meteor.isServer ? 'server' : 'client', results}));
    } finally {
      TAPi18n.conf = previous.conf;
      TAPi18n.languages_names = previous.names;
      TAPi18n.invalidateLanguagesCache();
    }
  });
});

if ((Meteor.settings.public || {}).tapI18nBenchmark) describe('TAPi18n - translation benchmark', function () {
  this.timeout(30000);
  it('measures ordinary and ready explicit lookups on the same catalog', function () {
    const iterations = 10000;
    const now = Meteor.isServer ? () => Number(process.hrtime.bigint()) / 1e6 : () => performance.now();
    const previous = TAPi18n.conf.supported_languages;
    const lookup = TAPi18n._getPackageI18nextProxy('tap-benchmark');
    TAPi18next.addResourceBundle('en', 'tap-benchmark', {
      hello: 'Hello __name__',
      ref: '$t(tap-benchmark:hello)',
      row: 'One row',
      row_plural: '__count__ rows'
    });
    const read = () => TAPi18n.__('message');
    const explicit = () => TAPi18n.__('message', {}, 'en');
    const options = {lng: 'en'};
    const explicitOption = () => TAPi18n.__('message', options);
    const results = [];
    let consumed = 0;
    function sample(fn) {
      const started = now();
      for (let i = 0; i < iterations; i++) consumed += fn().length;
      return (now() - started) * 1000 / iterations;
    }
    try {
      for (const size of [5, 60]) {
        TAPi18n.conf.supported_languages = ['en'];
        for (let i = 1; i < size; i++) TAPi18n.conf.supported_languages.push('x-' + i);
        TAPi18n.invalidateLanguagesCache();
        for (let i = 0; i < 500; i++) { read(); explicit(); }
        expect(explicit()).to.equal('English message');
        expect(explicitOption()).to.equal('English message');
        const ordinaryUs = [], explicitUs = [], optionUs = [];
        for (let i = 0; i < 5; i++) {
          optionUs.push(sample(explicitOption));
          if (i % 2) { ordinaryUs.push(sample(read)); explicitUs.push(sample(explicit)); }
          else { explicitUs.push(sample(explicit)); ordinaryUs.push(sample(read)); }
        }
        const median = samples => samples.sort((a, b) => a - b)[2];
        results.push({size, ordinaryUs: median(ordinaryUs), explicitUs: median(explicitUs), optionUs: median(optionUs)});
      }
      expect(consumed).to.be.greaterThan(0);
      const measure = (fn, expected) => {
        expect(fn()).to.equal(expected);
        return Array.from({length: 5}, () => sample(fn)).sort((a, b) => a - b)[2];
      };
      const interpolationUs = measure(() => lookup('hello', {name: 'Ada'}), 'Hello Ada');
      const referenceUs = measure(() => lookup('ref', {name: 'Ada'}), 'Hello Ada');
      const pluralUs = measure(() => lookup('row', {count: 2}), '2 rows');
      console.log(JSON.stringify({tapTranslation: Meteor.isServer ? 'server' : 'client',
        results, interpolationUs, referenceUs, pluralUs}));
    } finally {
      TAPi18next.removeResourceBundle('en', 'tap-benchmark');
      TAPi18n.conf.supported_languages = previous;
      TAPi18n.invalidateLanguagesCache();
    }
  });
});

if ((Meteor.settings.public || {}).tapI18nBenchmark) describe('TAPi18n - override benchmark', function () {
  it('measures changes to twenty labels on small and large dictionaries', function () {
    const ns = 'checkout-benchmark';
    const now = Meteor.isServer ? () => Number(process.hrtime.bigint()) / 1e6 : () => performance.now();
    const translate = TAPi18n._getPackageI18nextProxy(ns);
    const results = [];
    try {
      for (const size of [100, 100000]) {
        const data = {}, edits = {}, aliases = {};
        for (let i = 0; i < size; i++) data['item' + i] = 'Product ' + i;
        for (let i = 0; i < 20; i++) {
          edits['item' + i] = 'Offer ' + i;
          aliases['label' + i] = 'item' + i;
        }
        TAPi18n.addResourceBundle('en', ns, data);
        TAPi18n.setTranslationAliases('labels', aliases, ns);
        const samples = [];
        for (let i = 0; i < 5; i++) {
          const start = now();
          for (let j = 0; j < 100; j++) {
            TAPi18n.setTranslationOverrides('offers', {en: edits}, ns);
            TAPi18n.clearTranslationOverrides('offers', ns);
          }
          samples.push((now() - start) * 1000 / 100);
        }
        expect(translate('label19', {}, 'en')).to.equal('Product 19');
        results.push({size, setAndClearMicroseconds: samples.sort((a, b) => a - b)[2]});
      }
      console.log(JSON.stringify({tapI18nOverrides: Meteor.isServer ? 'server' : 'client', results}));
    } finally {
      TAPi18n.clearTranslationOverrides('offers', ns);
      TAPi18n.clearTranslationOverrides('labels', ns);
      TAPi18next.removeResourceBundle('en', ns);
    }
  });
});
