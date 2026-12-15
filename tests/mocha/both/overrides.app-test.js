import {expect} from 'chai';
import {TAPi18n, TAPi18next} from 'meteor/tap:i18n';
import {Meteor} from 'meteor/meteor';
import {Tracker} from 'meteor/tracker';
import {TapI18nTest, asPromise} from '../../helpers';

describe('TAPi18n - reversible translations', function () {
  const ns = 'shop-checkout';
  const store = TAPi18next.options.resStore;
  const literal = (data, group = 'cart') => TAPi18n.setTranslationOverrides(group, data, ns);
  const alias = (data, group = 'cart') => TAPi18n.setTranslationAliases(group, data, ns);
  const clear = (group = 'cart') => TAPi18n.clearTranslationOverrides(group, ns);
  const read = (key, lng = 'en', options = {}) => TAPi18next.t(ns + ':' + key, {...options, lng});
  const tags = ['en', 'pt', 'pt-BR', 'es', 'cc'];
  let resources, cache;

  beforeEach(function () {
    resources = tags.map(tag => store[tag]);
    cache = TAPi18n._loadTranslations_cache;
    TAPi18n._loadTranslations_cache = {};
    tags.forEach(tag => { store[tag] = {...store[tag]}; });
  });

  afterEach(function () {
    clear();
    clear('sale');
    TAPi18n.clearTranslationOverrides('cart');
    TAPi18n._loadTranslations_cache = cache;
    tags.forEach((tag, i) => {
      if (resources[i]) store[tag] = resources[i];
      else delete store[tag];
    });
  });

  it('keeps normal file and runtime precedence, including late files', function () {
    TAPi18n._loadFileBundle('en', ns, {title: 'Cart', pay: 'Pay'});
    TAPi18n.loadTranslations({en: {title: 'Basket'}}, ns);
    TAPi18n._loadFileBundle('en', ns, {title: 'New cart', pay: 'Buy'});
    expect(read('title')).to.equal('Basket');
    expect(read('pay')).to.equal('Buy');
  });

  it('copies input, replaces only the named group and restores the latest underlying values', function () {
    const config = {en: {title: 'Bag', extra: 'More'}};
    TAPi18n._loadFileBundle('en', ns, {title: 'Cart', pay: 'Pay'});
    expect(literal(config)).to.equal(true);
    config.en.title = 'Changed outside the API';
    expect(literal({en: {pay: 'Buy'}}, 'sale')).to.equal(true);
    TAPi18n.loadTranslations({en: {title: 'Basket'}}, ns);
    TAPi18n._loadFileBundle('en', ns, {title: 'New cart', pay: 'Purchase'});
    expect(read('title')).to.equal('Bag');
    expect(literal({en: {title: 'Bag'}})).to.equal(true);
    expect(store.en[ns]).not.to.have.own.property('extra');
    expect(literal({en: {title: 'Bag'}})).to.equal(false);
    expect(literal({})).to.equal(true);
    expect(read('title')).to.equal('Basket');
    expect(read('pay')).to.equal('Buy');
    expect(clear()).to.equal(false);
    expect(clear('sale')).to.equal(true);
    expect(read('pay')).to.equal('Purchase');
  });

  it('uses the project namespace by default and distinguishes absence from empty and non-string originals', function () {
    const key = 'shop_temporary_label';
    expect(TAPi18n.setTranslationOverrides('cart', {en: {[key]: ''}})).to.equal(true);
    expect(TAPi18next.t('project:' + key, {lng: 'en'})).to.equal('');
    expect(TAPi18n.clearTranslationOverrides('cart')).to.equal(true);
    expect(store.en.project || {}).not.to.have.own.property(key);
    const lines = ['One', 'Two'];
    TAPi18n.addResourceBundle('en', ns, {title: lines, label: 'Label'});
    literal({en: {title: '', label: 'Label'}});
    expect(read('title')).to.equal('');
    clear();
    expect(store.en[ns].title).to.equal(lines);
    expect(literal({en: {label: 'Label'}})).to.equal(false);
    expect(() => literal({en: {label: 'Competing'}}, 'sale')).to.throw();
    expect(clear()).to.equal(false);
  });

  it('prunes only synthetic buckets, even across namespaces and empty registrations', function () {
    delete store.es;
    literal({es: {pay: 'Pagar'}});
    TAPi18n.setTranslationOverrides('cart', {es: {other: 'Otro'}});
    clear();
    expect(store.es).not.to.have.own.property(ns);
    TAPi18n.clearTranslationOverrides('cart');
    expect(store).not.to.have.own.property('es');
    literal({es: {pay: 'Pagar'}});
    TAPi18n.addResourceBundle('es', ns, {});
    clear();
    expect(store.es[ns]).to.deep.equal({});
  });

  it('follows exact-language targets, including future writes, then falls back through the original key', function () {
    const map = {pay: 'express', submit: 'express'};
    expect(alias(map)).to.equal(false);
    map.pay = 'wrong';
    TAPi18n.addResourceBundle('en', ns, {express: 'Express checkout'});
    TAPi18n.addResourceBundle('pt', ns, {express: 'Compra rápida'});
    TAPi18n._loadLangFileObject('pt-BR', {[ns]: {pay: 'Pagar'}});
    expect(read('pay', 'pt-BR')).to.equal('Pagar');
    expect(read('submit', 'pt-BR')).to.equal('Compra rápida');
    expect(read('pay', 'es')).to.equal('Express checkout');
    TAPi18n.loadTranslations({'pt-BR': {express: 'Comprar'}}, ns);
    expect(read('pay', 'pt-BR')).to.equal('Comprar');
    expect(read('submit', 'pt-BR')).to.equal('Comprar');
    TAPi18n.addResourceBundle('pt-BR', ns, {pay: 'Pagar agora'});
    expect(read('pay', 'pt-BR')).to.equal('Comprar');
    expect(alias({})).to.equal(true);
    expect(read('pay', 'pt-BR')).to.equal('Pagar agora');
    expect(store.pt[ns]).not.to.have.own.property('pay');
  });

  it('restores the old source before using it as a new target', function () {
    expect(clear()).to.equal(false);
    TAPi18n.addResourceBundle('en', ns, {basket: 'Basket', cart: 'Cart'});
    alias({basket: 'cart'});
    expect(read('basket')).to.equal('Cart');
    expect(alias({cart: 'basket'})).to.equal(true);
    expect(read('cart')).to.equal('Basket');
    clear();
    expect(read('cart')).to.equal('Cart');
  });

  it('keeps setters independent, supports literals on shared targets and clears both kinds together', function () {
    TAPi18n.addResourceBundle('en', ns, {pay: 'Pay', express: 'Checkout', fast: 'Buy now'});
    alias({pay: 'express'});
    literal({en: {express: 'Order'}});
    expect(read('pay')).to.equal('Order');
    expect(literal({})).to.equal(true);
    expect(read('pay')).to.equal('Checkout');
    literal({en: {express: 'Order'}}, 'sale');
    expect(read('pay')).to.equal('Order');
    clear('sale');
    expect(read('pay')).to.equal('Checkout');
    alias({pay: 'fast'});
    expect(read('pay')).to.equal('Buy now');
    literal({en: {fast: ''}});
    expect(read('pay')).to.equal('');
    clear();
    expect(read('pay')).to.equal('Pay');
    expect(read('fast')).to.equal('Buy now');
  });

  it('keeps raw references, interpolation, context and plural forms explicit', function () {
    TAPi18n.addResourceBundle('en', ns, {
      cart: 'Cart', cart_plural: '__count__ carts', cart_gift: 'Gift cart',
      bag: '$t(shop-checkout:label) for __name__', label: 'Bag',
      bag_plural: '__count__ bags', bag_gift: 'Gift bag'
    });
    alias({cart: 'bag'});
    expect(read('cart', 'en', {name: 'Ada'})).to.equal('Bag for Ada');
    expect(read('cart', 'en', {count: 2})).to.equal('2 carts');
    expect(read('cart', 'en', {context: 'gift'})).to.equal('Gift cart');
    alias({cart: 'bag', cart_plural: 'bag_plural', cart_gift: 'bag_gift'});
    TAPi18n.addResourceBundle('es', ns, {cart: 'Carrito'});
    expect(read('cart', 'es', {count: 2})).to.equal('2 bags');
    expect(read('cart', 'en', {context: 'gift'})).to.equal('Gift bag');
    expect(store.en[ns].cart).to.equal(store.en[ns].bag);
  });

  it('rejects conflicting claims and unsafe input atomically, including dormant aliases', function () {
    alias({pay: 'checkout'});
    literal({en: {title: 'Cart'}});
    literal({es: {title: 'Carrito'}}, 'sale');
    expect(() => literal({en: {title: 'Bag'}}, 'sale'))
      .to.throw(/shop-checkout:title .*en.*cart.*sale/);
    const invalid = [
      () => alias({buy: 'buy'}), () => alias({a: 'b', b: 'a'}),
      () => alias({buy: 'pay'}, 'sale'), () => alias({checkout: 'buy'}, 'sale'),
      () => alias({pay: 'buy'}, 'sale'), () => alias({title: 'buy'}),
      () => literal({es: {pay: 'Pagar'}}),
      () => TAPi18n.setTranslationOverrides('sale', {en: {extra: 'More', title: 'Bag'}}, 'shop:checkout'),
      () => literal({en: {extra: 'More'}, 'pt-br': {title: 'Bag'}}),
      () => literal({en: {extra: 'More', amount: 3}}),
      () => literal({en: {'a.b': 'X'}}), () => alias({a: 'b:c'}),
      () => literal({en: JSON.parse('{"__proto__":"unsafe"}')}),
      () => alias({key: 'constructor'}), () => alias({pay: ''}),
      () => alias(null), () => literal([]), () => literal({en: []}),
      () => TAPi18n.setTranslationAliases('cart', {pay: 'buy'}, '__proto__')
    ];
    for (const operation of invalid) expect(operation).to.throw();
    expect(store.en[ns]).to.deep.equal({title: 'Cart'});
    TAPi18n.addResourceBundle('en', ns, {checkout: 'Checkout'});
    expect(read('pay')).to.equal('Checkout');
    expect(TAPi18n.clearTranslationOverrides('cart', 'shop:checkout')).to.equal(true);
    expect(read('title', 'es')).to.equal('Carrito');
  });
});

if (TapI18nTest.scenario === 'inferred') describe('TAPi18n - override integration', function () {
  const ns = 'checkout-promotions';
  const store = TAPi18next.options.resStore;
  const translate = TAPi18n._getPackageI18nextProxy(ns);
  const clear = () => TAPi18n.clearTranslationOverrides('shop', ns);

  afterEach(function () {
    clear();
    for (const tag of ['en', 'cc']) {
      if (store[tag]) delete store[tag][ns];
    }
  });

  if (Meteor.isClient) it('keeps a literal through a real download and reveals the downloaded value on clear', async function () {
    const loaded = TAPi18n._loaded_languages;
    const original = store.bb;
    try {
      TAPi18n._loaded_languages = loaded.filter(tag => tag !== 'bb');
      delete store.bb;
      TAPi18n.setTranslationOverrides('shop', {bb: {message: 'Basket'}});
      TAPi18n.setTranslationAliases('shop', {cart_title: 'message'});
      await asPromise(TAPi18n._loadLanguage('bb'));
      expect(store.bb.project.message).to.equal('Basket');
      expect(store.bb.project.cart_title).to.equal('Basket');
      TAPi18n.clearTranslationOverrides('shop');
      expect(store.bb.project.message).to.equal('bb message');
      expect(store.bb.project).not.to.have.own.property('cart_title');
    } finally {
      TAPi18n.clearTranslationOverrides('shop');
      TAPi18n._loaded_languages = loaded;
      if (original) store.bb = original;
      else delete store.bb;
    }
  });

  if (Meteor.isClient) it('updates current, explicit and fallback readers once per change without subscribing writers', async function () {
    await asPromise(TAPi18n._prepareLanguageSpecificTranslator('cc'));
    await asPromise(TAPi18n._prepareLanguageSpecificTranslator('en'));
    TAPi18n.addResourceBundle('en', ns, {title: 'Cart'});
    const config = {en: {title: 'Bag', heading: 'Bags'}};
    const previousCache = TAPi18n._loadTranslations_cache;
    TAPi18n._loadTranslations_cache = {};
    const computations = [];
    const runs = [0, 0, 0, 0, 0];
    const labels = [];
    const watch = (index, fn) => computations.push(Tracker.autorun(() => {
      runs[index]++;
      labels[index] = fn();
    }));
    try {
      watch(0, () => translate('title'));
      watch(1, () => translate('title', {}, 'cc'));
      watch(2, () => translate('title', {lng: 'cc'}, 'en'));
      watch(3, () => [TAPi18n.getLanguage(), TAPi18n.getLanguagesCached()]);
      watch(4, () => TAPi18n.setTranslationOverrides('shop', config, ns));
      Tracker.flush();
      expect(runs).to.deep.equal([2, 2, 2, 1, 1]);
      expect(labels.slice(0, 3)).to.deep.equal(['Bag', 'Bag', 'Bag']);
      expect(TAPi18n.setTranslationOverrides('shop', config, ns)).to.equal(false);
      expect(() => TAPi18n.setTranslationAliases('shop', {title: 'offer'}, ns)).to.throw();
      Tracker.flush();
      expect(runs).to.deep.equal([2, 2, 2, 1, 1]);
      clear();
      Tracker.flush();
      expect(labels.slice(0, 3)).to.deep.equal(['Cart', 'Cart', 'Cart']);
      expect(TAPi18n.setTranslationAliases('shop', {title: 'offer'}, ns)).to.equal(false);
      Tracker.flush();
      expect(runs).to.deep.equal([3, 3, 3, 1, 1]);
      TAPi18n._loadLangFileObject('cc', {[ns]: {title: 'Original'}});
      Tracker.flush();
      expect(labels.slice(0, 3)).to.deep.equal(['Cart', 'Original', 'Original']);
      TAPi18n.loadTranslations({cc: {offer: 'Special'}}, ns);
      Tracker.flush();
      expect(labels.slice(0, 3)).to.deep.equal(['Cart', 'Special', 'Special']);
      expect(runs).to.deep.equal([5, 5, 5, 1, 1]);
      TAPi18n.addResourceBundle('cc', ns, {title: 'New original'});
      Tracker.flush();
      expect(runs).to.deep.equal([5, 5, 5, 1, 1]);
      clear();
      Tracker.flush();
      expect(labels[1]).to.equal('New original');
      TAPi18n.invalidateLanguagesCache();
      Tracker.flush();
      expect(runs).to.deep.equal([6, 6, 6, 2, 1]);
    } finally {
      computations.forEach(computation => computation.stop());
      TAPi18n._loadTranslations_cache = previousCache;
    }
  });

  if (Meteor.isServer) it('leaves the file dictionary intact across incremental server registrations', function () {
    const files = TAPi18n.translations.cc;
    const entries = files[ns] = {title: 'Cart', pay: 'Pay', express: 'Checkout'};
    try {
      TAPi18n.setTranslationAliases('shop', {pay: 'express'}, ns);
      TAPi18n.setTranslationOverrides('shop', {cc: {title: 'Bag'}}, ns);
      TAPi18n._registerServerTranslator('cc', ns, entries);
      expect(translate('pay', {}, 'cc')).to.equal('Checkout');
      expect(translate('title', {}, 'cc')).to.equal('Bag');
      expect(files[ns]).to.equal(entries);
      expect(entries).to.deep.equal({title: 'Cart', pay: 'Pay', express: 'Checkout'});
      const update = Object.freeze({title: 'Basket', express: 'Order'});
      Object.assign(entries, update);
      TAPi18n._registerServerTranslator('cc', ns, update);
      expect(translate('pay', {}, 'cc')).to.equal('Order');
      clear();
      expect(translate('pay', {}, 'cc')).to.equal('Pay');
      expect(translate('title', {}, 'cc')).to.equal('Basket');
    } finally {
      delete files[ns];
    }
  });

  it('adds no enumeration of the incoming bundle or stored dictionary for twenty overrides', function () {
    const updates = {}, values = {};
    for (let i = 0; i < 20; i++) updates['item' + i] = 'Updated';
    for (let i = 0; i < 10000; i++) values['item' + i] = 'Original';
    let scans = 0;
    const counted = object => new Proxy(object, {
      ownKeys(target) { scans++; return Reflect.ownKeys(target); }
    });
    const bundle = counted(values);
    TAPi18n.addResourceBundle('en', ns, bundle);
    const baseline = scans;
    store.en[ns] = counted(store.en[ns]);
    scans = 0;
    TAPi18n.setTranslationOverrides('shop', {en: updates}, ns);
    TAPi18n.setTranslationAliases('shop', {label: 'item0'}, ns);
    expect(scans).to.equal(0);
    expect(translate('label')).to.equal('Updated');
    TAPi18n.addResourceBundle('en', ns, bundle);
    expect(translate('label')).to.equal('Updated');
    clear();
    expect(scans).to.equal(baseline);
    expect(translate('item0')).to.equal('Original');
  });
});
