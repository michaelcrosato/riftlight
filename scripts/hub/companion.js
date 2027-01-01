/**
 * companion.js — the hub's side inside a game page, on the games' separate address.
 *
 * The hub (52in1.com) and the games (a separate address) are different sites,
 * so the hub cannot reach into a game's frame. The game page tells it what it
 * needs instead, by postMessage: the mouse near the top or a touch (to bring
 * the player's bar back), the controller as this frame sees it (some browsers
 * show a pad only to the frame with focus), and it holds its own sound while
 * the hub's cards are up between a game night's rounds.
 *
 * No game file carries it: the Worker adds it as the first script of every
 * game page it serves (cloudflare/worker.js), and so does pnpm dev, so it is
 * in place before the game's own first script. A game opened on its own page
 * has no hub around it, and the companion does nothing.
 *
 * Messages carry `hubFrame`. From the hub (only the window around this one is
 * listened to): 'pads' { want }, 'hush' { on }, 'settings' { settings },
 * 'ds-input' { gyro, accel, touches }, 'cover' { on }. The hub can also request one-shot
 * launch milestones with 'launch' { on, supportsPlay }. The replies are
 * 'launch-input' and, in supporting games, 'launch-play', with no payload.
 * Separately, 'activity' { on } asks for game phases and input edges
 * ('activity' { kind }) while measuring a supported game.
 * To the hub: 'hello', 'wake', 'pads'
 * { pads }, 'hushed' { on, contexts, media }, 'ds-light' { colour },
 * 'ds-trigger' { which, effect }, 'ds-want' { input }. The session protocol
 * (lib/hub/session.js) is separate and unchanged.
 *
 * The hush, which the hub did from outside until games moved: while the
 * cards are up, the game's Web Audio contexts are suspended and its audio and
 * video elements muted; when play starts it gets back the sound it had. A sound the game
 * starts (a source node's start(), a media element's play()) says which
 * context or element is the game's; a context it asks to resume while hushed
 * is resumed once the hush lifts. A game night's round page (?aihub=1) starts
 * hushed, since it loads under the cards, until the hub says otherwise. On a
 * phone or a tablet a game on the wall is hushed while its page is out of sight.
 *
 * While something of the hub's lies over the game ('cover': Settings, a
 * question, a card, its bar in a controller's hands), the keys and the
 * controller are the hub's: the game hears no key pressed, holds no pointer,
 * and sees every controller at rest.
 *
 * The player's settings (ui/frames.js sends them, and again on every change),
 * which the game reads as window.AIHubSettings (lib/hub/catalogue.md,
 * *Settings and the DualSense*). Two the companion applies itself, so they
 * reach every game without a change to it: the master volume, as a gain in
 * front of each Web Audio context's speakers and on each audio and video
 * element; and the vibration, scaling every rumble the game asks of a
 * controller, and dropping those and a phone's own once it is off. The rest the
 * game applies: its music and its other sounds by
 * the music and effects volumes, its voice features only once the
 * microphone is allowed (micLater: allowed after this game was opened, so it
 * reaches the game once it is opened again). The last settings are kept on the games' address
 * ('ai-hub:settings'), so a game that reads them as it starts has them before
 * the hub's word comes.
 *
 * The DualSense, while the player has its extras on for games: the game asks
 * for a light bar colour and a trigger effect, and reads the motion and the
 * touches, which the hub sends once a frame after the game first reads them.
 * The game never opens the controller itself: the hub has it.
 *
 * A game that writes its page anew as it opens (document.open: my-3D2dge's
 * play file opens each of its games so; or document.write after the page
 * has loaded, which opens it without a word) has the browser erase the
 * listeners on its window; the companion adds its own back as open(),
 * write() or writeln() returns.
 *
 * The picture on a TV (assets/js/ui/tv.js): the hub names the frame with how
 * many pixels the game is to draw, 540, 720 or 1080 lines of them, and the
 * companion gives the game that many to a pixel of its page's
 * (devicePixelRatio) before its first line. The browser stretches the picture.
 *
 * Motion aim, while the player has it on and the game reads no motion of its
 * own: the DualSense's turns are added to its right stick wherever the game
 * reads it (navigator.getGamepads), as a console's gyro aiming does, so a
 * game that aims or looks with the right stick aims by motion unchanged.
 *
 * The game's storage (lib/hub/saves.md; the hub's side is assets/js/saves.js):
 * the hub names the frame with it, and from its first line the game's
 * localStorage is that, its own alone, and not the one the browser has every
 * game share, which Safari empties as it closes. What the game writes is told
 * to the hub ('save' { g, n, data }), which keeps it, and says 'save-own'
 * { since } where the game goes on here though it was opened in another tab
 * since. When the hub is about to
 * take the page away ('save-now'), the game hears what a page hears then a
 * moment early, while the hub can still hear the game ('saved' { g }). A
 * session's page (?aihub=1) is never named so.
 */
(function (win) {
  if (win.__hubCompanion) return;
  win.__hubCompanion = true;
  var parent = win.parent;
  if (!parent || parent === win) return;

  // What the hub tells the game's page before its first line, words in its frame's name: the picture, WebGL (below), and
  // last, up to the name's end, the game's storage.
  var words = win.name || '';
  var stored = words.indexOf('hub-save:');
  var storedText = stored < 0 ? null : words.slice(stored + 9);
  if (stored >= 0) words = words.slice(0, stored);
  var told = ' ' + words + ' ';
  var picture = / hub-picture:(\w+) /.exec(told);
  var pixels = picture && { smooth: 1, balanced: 4 / 3, sharp: 2 }[picture[1]];
  if (pixels && pixels < win.devicePixelRatio) {
    try {
      Object.defineProperty(win, 'devicePixelRatio', { configurable: true, enumerable: true, writable: true, value: pixels });
    } catch (e) {
      /* the screen's own */
    }
  }

  // Android's Chrome and web view (a phone's, or a TV's with 52in1's app) put every controller's buttons and sticks in the
  // standard places, and leave out only the word for one they have no table for: a game that asks for it hears it, as the
  // hub does (assets/js/ui/pad.js, isPad).
  if (/\bAndroid\b.*\bChrome\//.test(win.navigator.userAgent) && win.Gamepad) {
    try {
      var mappingOf = Object.getOwnPropertyDescriptor(win.Gamepad.prototype, 'mapping').get;
      Object.defineProperty(win.Gamepad.prototype, 'mapping', {
        configurable: true,
        enumerable: true,
        get: function () {
          var mapping = mappingOf.call(this);
          return mapping === '' && this.buttons.length > 16 && this.axes.length > 3 ? 'standard' : mapping;
        },
      });
    } catch (e) {
      /* as the browser says it */
    }
  }

  // WebGPU on an older Android or graphics chip is its lighter form or nothing (its compatibility mode, on OpenGL ES 3.1),
  // and comes only to a page that asks for it by name. A game that needs WebGPU is given that there, with a helper for what
  // it refuses (webgpu-light.js), fetched on such a device alone. The hub counts it too (assets/js/webgpu.js).
  var gpu = win.GPU && win.GPU.prototype;
  var requestAdapter = gpu && typeof gpu.requestAdapter === 'function' ? gpu.requestAdapter : null;

  // A game three.js draws needs neither (the hub's word for one is hub-webgl): without the whole of WebGPU, as on most TVs,
  // three.js has a WebGL half of its own. The games set it aside, and stop: they ask for an adapter themselves, clear
  // `renderer._getFallback`, or look what they got. So here that half stays, and a helper answers the rest (webgpu-webgl.js).
  var noWebGpu = null;
  /** The helper, or null where the browser has the whole of WebGPU: then nothing here is different. */
  var withWebGl = function () {
    noWebGpu = noWebGpu || Promise.resolve(requestAdapter && win.navigator.gpu ? requestAdapter.call(win.navigator.gpu) : null).then(function (adapter) {
      // A software one has the API but not the speed to play on.
      var software = adapter && (adapter.info && 'isFallbackAdapter' in adapter.info ? adapter.info.isFallbackAdapter : adapter.isFallbackAdapter);
      return adapter && !software ? null : import('/lib/hub/webgpu-webgl.js');
    }).catch(function () { return null; });
    return noWebGpu;
  };
  if (told.indexOf(' hub-webgl ') >= 0) {
    var renderers = new WeakMap();
    try {
      // three.js's renderer sets this once itself, as it is made. Whatever the game sets then is for a browser with WebGPU.
      Object.defineProperty(win.Object.prototype, '_getFallback', {
        configurable: true,
        get: function () {
          var own = renderers.get(this);
          return own && (own.webgl || own.fallback);
        },
        set: function (fallback) {
          var renderer = this;
          var own = renderers.get(renderer);
          if (own) {
            own.fallback = fallback;
            return;
          }
          own = { fallback: fallback, webgl: null };
          renderers.set(renderer, own);
          var backend = renderer.backend;
          if (!backend || !backend.isWebGPUBackend) return;
          var init = backend.init;
          backend.init = function () {
            var args = arguments;
            return withWebGl().then(function (helper) {
              if (!helper) return init.apply(backend, args);
              return helper.webglHalf(renderer, fallback).then(function (half) {
                own.webgl = function () { return half; };
                throw new Error('No WebGPU here: three.js draws with WebGL');
              });
            });
          };
        },
      });
      if (!win.navigator.gpu) {
        // three.js 0.182 reads this as it loads.
        win.GPUShaderStage = win.GPUShaderStage || { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
        Object.defineProperty(win.navigator, 'gpu', {
          configurable: true,
          value: {
            requestAdapter: function () { return withWebGl().then(function (helper) { return helper && helper.adapter; }); },
            getPreferredCanvasFormat: function () { return 'bgra8unorm'; },
            wgslLanguageFeatures: new Set(),
          },
        });
      } else if (requestAdapter) {
        gpu.requestAdapter = function (options) {
          var self = this;
          return withWebGl().then(function (helper) { return helper ? helper.adapter : requestAdapter.call(self, options); });
        };
      }
    } catch (e) {
      /* the game says what it needs, as it does anywhere */
    }
  } else if (requestAdapter) {
    var whole = null;
    var helper = null;
    gpu.requestAdapter = function (options) {
      var self = this;
      var named = Boolean(options && options.featureLevel === 'compatibility');
      return requestAdapter.call(self, options).then(function (adapter) {
        if (adapter && (!named || adapter.features.has('core-features-and-limits'))) return adapter;
        // Nothing, or the lighter form by the game's own asking, which a browser older than its name gives as the whole.
        whole = whole || requestAdapter.call(self);
        return whole.then(function (found) {
          if (found) return adapter;
          return Promise.resolve(adapter || requestAdapter.call(self, Object.assign({}, options, { featureLevel: 'compatibility' }))).then(function (light) {
            if (!light) return light;
            helper = helper || import('/lib/hub/webgpu-light.js').catch(function () {});
            return helper.then(function () { return light; });
          });
        });
      });
    };
  }

  // A moment's seed comes after the # (assets/js/session/app.js, roundSrc), so the page the browser already has plays
  // it. It goes where the game's session client looks, ?aihub-seed=, before that or any script of the game runs.
  var seed = /^#(\d+)$/.exec(win.location.hash || '');
  var asksSeed = /([?&]aihub-seed=)(?=&|$)/;
  if (seed && asksSeed.test(win.location.search)) {
    try {
      win.history.replaceState(null, '', win.location.pathname + win.location.search.replace(asksSeed, '$1' + seed[1]));
    } catch (e) {
      /* the round plays unseeded */
    }
  }

  var post = function (msg) {
    try {
      parent.postMessage(msg, '*');
    } catch (e) {
      /* the hub went away */
    }
  };

  /* --- the game's storage, its own ---------------------------------------- */

  // The browser's own, which every game at this address shares; null where the browser refuses it.
  var shared = null;
  try {
    shared = win.localStorage;
  } catch (e) {
    /* refused */
  }
  /** The storage the hub named, once it is the game's (keepStorage): what the page's hiding, leaving and end do to it. Null without one. */
  var storage = storedText !== null && typeof Proxy === 'function' ? keepStorage(storedText) : null;

  /**
   * The game's localStorage from here on: `text`, the JSON the hub named the
   * frame with. `data` is each key's value, null for one the game took away;
   * `g` which copy of the game's storage it is; `since` when this page's game was
   * opened, and `by` when the one was that the hub last heard of, for the `n`th
   * time. A key it says nothing of is looked for in the shared storage, and
   * kept from then on, which brings over what the game stored before the hub
   * kept it; not with `bare`, once the player has started over, nor with
   * `alone`, for a game first played on this device since then: what is there
   * under its keys is another game's. What the game writes goes there too, where
   * there is room, and one that is alone writes over nothing but its own.
   *
   * The keys that hold the player's progress (`names`, the game's hub:saves)
   * are held closer, as the browser may be shared: they are looked for there
   * once (`first`), and an account's (`account`) are never written there, where
   * whoever signs in next would find them. Where the account's save is already
   * the game's (`theirs`), what is found is told to the hub ('save-found'), which
   * asks the player.
   *
   * The hub hears what changed almost at once (SOON_MS, for what is written with
   * it), and then at most every TELL_MS; without that wait while the page is
   * hidden or going. A page that is going may not be heard any more (Chromium
   * drops what a frame being removed says), so what it tells then stays in the
   * shared storage too, under LEFT and this copy's id: the next page of the same
   * copy puts it on top, where the hub has heard nothing later.
   *
   * A page that loads itself again goes on from the frame's name, which gets
   * the storage as it is then (`again`), and tells the hub all of it once more,
   * as its last words may not have been heard. Chromium takes a name given in
   * beforeunload and not one given in pagehide, and an iPhone knows only
   * pagehide: hence both.
   */
  function keepStorage(text) {
    var kept;
    try {
      kept = JSON.parse(text);
    } catch (e) {
      return null;
    }
    if (!kept || !kept.data || typeof kept.g !== 'string') return null;
    var SOON_MS = 50;
    var TELL_MS = 500;
    var toldAt = 0;
    var MOST = 5000000; // characters, as a browser's own
    var LEFT = 'ai-hub:save:';
    var LEFT_MS = 30 * 86400000;
    var names = Array.isArray(kept.names) ? kept.names : [];
    var own = Object.create(null);
    var used = 0;
    var n = Number(kept.n) || 0;
    var since = Number(kept.since) || 0;
    var by = Number(kept.by) || 0;
    var untold = null;
    var going = false;
    var timer = 0;
    var left = null;
    var list = null;
    var later = win.setTimeout;
    var never = win.clearTimeout;
    var turnEnds = win.queueMicrotask;
    var soon = false;
    var named = function (key) {
      return names.some(function (name) {
        return name.slice(-1) === '*' ? key.slice(0, name.length - 1) === name.slice(0, -1) : key === name;
      });
    };
    /** Whether the shared storage has a word in what `key` is: never on the hub's own keys, nor on the player's progress. */
    var isShared = function (key) { return !kept.bare && !kept.alone && key.slice(0, 7) !== 'ai-hub:' && !named(key); };
    var inShared = function (key) {
      try {
        return isShared(key) ? shared.getItem(key) : null;
      } catch (e) {
        return null;
      }
    };
    /** The storage's `key` becomes `value` (null: taken away), here alone. */
    var put = function (key, value) {
      if (own[key] != null) used -= key.length + own[key].length;
      if (value !== null) used += key.length + value.length;
      own[key] = value;
      list = null;
    };
    /** ... and in the shared storage, where there is room. `was` is what the game had under `key` before. */
    var share = function (key, value, was) {
      if (kept.account && named(key)) return;
      try {
        var there = kept.alone ? shared.getItem(key) : null;
        if (there !== null && there !== was) return;
        if (value === null) shared.removeItem(key);
        else shared.setItem(key, value);
      } catch (e) {
        /* full or refused: the hub keeps it */
      }
    };
    var tell = function () {
      if (timer) never.call(win, timer);
      timer = 0;
      if (!untold) return;
      n++;
      by = since;
      toldAt = Date.now();
      post({ hubFrame: 'save', g: kept.g, n: n, data: untold });
      try {
        if (going || win.document.hidden) {
          left = left || Object.create(null);
          for (var key in untold) left[key] = untold[key];
          shared.setItem(LEFT + kept.g, JSON.stringify({ since: since, n: n, at: Date.now(), data: left }));
        } else if (left) {
          // In sight, the hub hears all of it: what was left before is old now.
          left = null;
          shared.removeItem(LEFT + kept.g);
        }
      } catch (e) {
        /* full or refused: the hub may have heard */
      }
      untold = null;
    };
    var changed = function (key) {
      untold = untold || Object.create(null);
      untold[key] = own[key];
      if (going || win.document.hidden) return tell();
      if (timer || soon) return;
      var rest = toldAt + TELL_MS - Date.now();
      if (rest <= 0 && turnEnds) {
        // The first after a pause goes as the game's own turn ends: on a slow device a timer waits behind frame after frame,
        // and the page may be gone by then.
        soon = true;
        turnEnds.call(win, function () { soon = false; tell(); });
      } else timer = later.call(win, tell, Math.min(TELL_MS, Math.max(SOON_MS, rest)));
    };
    /** Its value, null for none. A list of the keys shows other games' too, as the browser's does: seen is not taken over. */
    var look = function (key) { return key in own ? own[key] : inShared(key); };
    /** The same, taken over from the shared storage the first time the game reads it. */
    var read = function (key) {
      var value = look(key);
      if (value !== null && !(key in own)) {
        put(key, value);
        changed(key);
      }
      return value;
    };
    var sharedKeys = function () {
      var all = [];
      try {
        for (var i = 0; i < shared.length; i++) all.push(shared.key(i));
      } catch (e) {
        /* refused */
      }
      return all;
    };
    var keys = function () {
      if (list) return list;
      list = [];
      for (var key in own) if (own[key] !== null) list.push(key);
      if (!kept.bare) sharedKeys().forEach(function (other) { if (!(other in own) && isShared(other)) list.push(other); });
      return list;
    };
    var write = function (key, value) {
      if (own[key] === value) return;
      if (used + key.length + value.length - (own[key] == null ? 0 : key.length + own[key].length) > MOST) {
        throw new win.DOMException("Failed to execute 'setItem' on 'Storage': Setting the value of '" + key + "' exceeded the quota.", 'QuotaExceededError');
      }
      var was = own[key];
      put(key, value);
      share(key, value, was);
      changed(key);
    };
    var remove = function (key) {
      var was = look(key);
      if (was === null) return;
      put(key, null);
      share(key, null, was);
      changed(key);
    };
    /** Its own alone, and nothing of the shared storage's, where other games' saves lie. */
    var clear = function () {
      for (var key in own) if (own[key] !== null) {
        put(key, null);
        changed(key);
      }
    };

    Object.keys(kept.data).forEach(function (key) { put(key, kept.data[key] === null ? null : String(kept.data[key])); });
    // The player's progress from before the hub kept any. The hub hears that it was looked for, and what was found where it is to ask.
    if (kept.first) {
      var found = {};
      sharedKeys().forEach(function (key) {
        if (!kept.alone && named(key) && key.slice(0, 7) !== 'ai-hub:') found[key] = shared.getItem(key);
      });
      if (!kept.theirs) {
        for (var old in found) if (!(old in own)) {
          put(old, found[old]);
          changed(old);
        }
        tell();
      }
      post({ hubFrame: 'save-found', g: kept.g, data: kept.theirs ? found : {} });
    }
    // What this copy's last page told as it went; another copy's, once nobody can want it.
    sharedKeys().forEach(function (key) {
      if (key.slice(0, LEFT.length) !== LEFT) return;
      try {
        var last = JSON.parse(shared.getItem(key));
        var mine = key === LEFT + kept.g;
        if (mine && (last.since > by || (last.since === by && last.n > n))) {
          n = Math.max(n, last.n);
          for (var one in last.data) {
            put(one, last.data[one]);
            changed(one);
          }
        }
        if (mine || !(Date.now() - last.at < LEFT_MS)) shared.removeItem(key);
      } catch (e) {
        /* nobody's */
      }
    });
    if (kept.again) for (var all in own) changed(all);

    var methods = Object.create(win.Storage ? win.Storage.prototype : Object.prototype, {
      getItem: { value: function (key) { return read(String(key)); } },
      setItem: { value: function (key, value) { write(String(key), String(value)); } },
      removeItem: { value: function (key) { remove(String(key)); } },
      clear: { value: clear },
      key: { value: function (i) { var all = keys(); return i >= 0 && i < all.length ? all[Math.floor(i)] : null; } },
    });
    // (an object of its own under the Proxy: ownKeys must name every property its target cannot lose)
    var store = new Proxy(Object.create(methods), {
      get: function (target, key) {
        if (key === 'length') return keys().length;
        if (typeof key === 'symbol' || key in target) return target[key];
        var value = read(key);
        return value === null ? undefined : value;
      },
      set: function (target, key, value) {
        if (typeof key !== 'symbol') write(key, String(value));
        return true;
      },
      has: function (target, key) {
        return key in target || (typeof key !== 'symbol' && look(key) !== null);
      },
      deleteProperty: function (target, key) {
        if (typeof key !== 'symbol') remove(key);
        return true;
      },
      ownKeys: function () { return keys().slice(); },
      getOwnPropertyDescriptor: function (target, key) {
        var value = typeof key === 'symbol' ? null : look(key);
        return value === null ? undefined : { value: value, writable: true, enumerable: true, configurable: true };
      },
    });
    try {
      Object.defineProperty(win, 'localStorage', { configurable: true, enumerable: true, get: function () { return store; } });
    } catch (e) {
      return null; // the browser keeps its own, as before the hub kept any
    }

    return {
      hidden: tell,
      /** The page is going, or is about to load itself again. */
      leaving: function () {
        going = true;
        tell();
        try {
          win.name = words + 'hub-save:' + JSON.stringify({ g: kept.g, since: since, by: by, n: n, bare: kept.bare, alone: kept.alone, account: kept.account, names: names, again: true, data: own });
        } catch (e) {
          /* LEFT has what the hub did not hear */
        }
      },
      /** It stayed after all (a leaving called off, a page come back to). */
      stayed: function () { going = false; },
      /** The storage is this page's from `at` on, later than another tab's that was opened meanwhile. */
      mine: function (at) { since = Math.max(since, Number(at) || 0); },
      /** The hub is about to take the page away: the game hears it now, as from a browser, and saves. */
      last: function () {
        going = true;
        var doc = win.document;
        try {
          Object.defineProperty(doc, 'hidden', { configurable: true, value: true });
          Object.defineProperty(doc, 'visibilityState', { configurable: true, value: 'hidden' });
          doc.dispatchEvent(new win.Event('visibilitychange', { bubbles: true }));
          win.dispatchEvent(new win.PageTransitionEvent('pagehide', { persisted: false }));
        } catch (e) {
          /* what it has written is told all the same */
        }
        tell();
        post({ hubFrame: 'saved', g: kept.g });
      },
    };
  }
  // Only a separate, explicitly requested test frame instruments rendering.
  // Ordinary play never runs the device benchmark or samples frame rates.
  if (/(?:[?&])matrixTest=/.test(win.location?.search || '')) {
    (function benchmark() {
      const sample = new URLSearchParams(win.location.search).get('matrixTest');
      if (!/^[\da-f-]{36}$/i.test(sample)) return;
      const times = [];
      let active = false, finished = false, pending = false, started = false;
      let backend = 'unknown', width = 0, height = 0, count = 0, completed = 0;
      let host, run, build;

      // A connected canvas can be warming pipelines behind an opaque progress
      // screen. Test occlusion only until the first visible presentation.
      function covered(canvas) {
        const doc = canvas.ownerDocument;
        if (!doc?.elementsFromPoint) return false;
        const box = canvas.getBoundingClientRect();
        const x = box.left + box.width / 2, y = box.top + box.height / 2;
        for (const el of doc.elementsFromPoint(x, y)) {
          if (el === canvas) break;
          if (el.contains(canvas) || !el.matches('#loader,#loading,#load,#boot,#splash,.loader,.loading,[role="progressbar"],[aria-busy="true"]')) continue;
          const r = el.getBoundingClientRect();
          if (r.width < box.width * .9 || r.height < box.height * .9) continue;
          if (el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) === false) continue;
          const style = doc.defaultView.getComputedStyle(el);
          if (style.opacity < .9 || style.visibility === 'hidden') continue;
          if (style.backgroundImage !== 'none' || /^rgb\(/.test(style.backgroundColor) || el.getAttribute('aria-busy') === 'true') return true;
        }
        return false;
      }
      function draw(canvas, kind) {
        if (!active || !canvas?.isConnected || times.length >= 12000) return;
        const time = win.document.timeline?.currentTime;
        if (time == null || time === times.at(-1)) return;
        if (backend !== 'unknown' && backend !== kind) return;
        if (!times.length && (!canvas.clientWidth || !canvas.clientHeight ||
          canvas.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) === false || covered(canvas))) return;
        backend = kind;
        width = canvas.width;
        height = canvas.height;
        times.push(time);
      }
      function observe(prototype, method, kind) {
        if (!prototype?.[method]) return;
        const call = prototype[method];
        prototype[method] = function (...args) {
          const value = call.apply(this, args);
          draw(this.canvas, kind);
          return value;
        };
      }
      observe(win.GPUCanvasContext?.prototype, 'getCurrentTexture', 'WebGPU');
      for (const [prototype, kind] of [[win.WebGL2RenderingContext?.prototype, 'WebGL2'], [win.WebGLRenderingContext?.prototype, 'WebGL']]) {
        for (const method of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) observe(prototype, method, kind);
      }
      const send = (hubFrame, data) => parent.postMessage({ hubFrame, sample, run, build, path: win.location.pathname, data }, host);
      function finish(outcome) {
        if (finished) return;
        finished = true;
        active = false;
        const data = { outcome, backend, width, height };
        if (outcome === 'measured') {
          const end = times[0] + 30000;
          const hits = times.filter(t => t < end);
          const gaps = hits.map((t, i) => (hits[i+1] ?? end) - t);
          Object.assign(data, { startup: Math.round(hits[0]), elapsed: 30000, frames: hits.length,
            fps: Math.round(hits.length / 30 * 10) / 10, worst: Math.round(Math.max(...gaps)), stalls: gaps.filter(g => g > 100.5).length });
        }
        send('test-result', data);
      }
      const now = () => win.performance.now();
      function tick() {
        if (finished || win.document.hidden) return;
        if (times.length >= 2 && now() - times[0] >= 30000) return finish(completed ? 'measured' : 'partial');
        const api = win.attract;
        if (!pending && api && Array.isArray(api.clips) && api.clips.length && typeof api.play === 'function') {
          const name = api.clips[count++ % api.clips.length];
          pending = active = true;
          const start = now();
          try {
            const done = api.play(name);
            if (!done?.then) return finish('error');
            done.then(() => {
              if (now() - start < 100) return finish('error');
              pending = false;
              completed++;
            }, () => finish('error'));
          } catch { return finish('error'); }
        }
        win.requestAnimationFrame(tick);
      }
      win.addEventListener('message', e => {
        const m = e.data;
        if (started || e.source !== parent || m?.hubFrame !== 'test-start' || m.sample !== sample || m.path !== win.location.pathname) return;
        const local = ['localhost','127.0.0.1'].includes(win.location.hostname);
        if (e.origin !== 'https://52in1.com' && !(local && /^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(e.origin))) return;
        started = true;
        host = e.origin;
        run = m.run;
        build = m.build;
        // The page must carry the run the catalogue and parent asked for.
        const record = win.document.getElementById('my-game-matrix-run');
        try { if (!record || JSON.parse(record.textContent).id !== run) return finish('unsupported'); }
        catch { return finish('unsupported'); }
        send('test-started');
        win.setTimeout(() => finish(!count || !times.length ? 'unsupported' : 'partial'), Math.max(1, 60000 - now()));
        win.requestAnimationFrame(tick);
      });
      // The stamp is normally at the bottom of the page. Wait until parsed.
      const ready = () => post({ hubFrame: 'test-ready', sample, path: win.location.pathname });
      if (win.document.readyState === 'loading') win.document.addEventListener('DOMContentLoaded', ready, { once: true });
      else ready();
    })();
  }
  // The start check, on the frame the maker's own upload page opens once a game is up (?startCheck=<id>). Ordinary
  // play is never watched.
  var startListen = /(?:[?&])startCheck=/.test(win.location?.search || '') ? startCheck() : null;

  /**
   * Whether the game starts, for its maker (assets/js/upload/check.js, api/uploads.js recordStart). From the
   * companion's first line it keeps the first uncaught error and counts the frames a visible canvas is drawn on (2D,
   * WebGL, WebGPU), and it looks for words or a picture on the page. Asked by 'start-check' { id } from the hub's own
   * page alone, it answers 'start-result' { id, outcome, ms, error }: 'started' once a canvas is drawn on START_FRAMES
   * frames, or once words or a picture show with no error before them; else, after START_MS of time the frame was
   * drawn (a browser draws no frame that is hidden or scrolled out of sight, nor one whose page is still busy
   * loading, and none of that counts against the game), 'error' with the first uncaught error, or with none 'started'
   * for a canvas drawn once and still since (still), and 'blank' for nothing at all. It watches from the start, and
   * answers once asked; it says 'start-ready' { id } as it begins, so the page asks as soon as it can. Returns what adds
   * its window listeners again (a page written anew erases them), or null for an id that is not one.
   */
  function startCheck() {
    var id = new URLSearchParams(win.location.search).get('startCheck') || '';
    if (!/^[a-z0-9]{8,40}$/i.test(id)) return null;
    var START_MS = 10000;
    var START_FRAMES = 3;
    var clock = win.performance;
    var begun = clock.now();
    var frames = 0;
    var drawnOn = new WeakSet();
    var lastFrame = null;
    var firstDraw = null;
    var firstShow = null;
    var firstError = null;
    var visible = 0;
    var lastTick = begun;
    var host = null;
    var outcome = null;
    var sent = false;
    // When the browser last drew the frame: time counts only while it does.
    var painted = null;
    var paint = function () {
      painted = clock.now();
      if (!outcome) win.requestAnimationFrame(paint);
    };

    var drew = function (canvas) {
      if (outcome || !canvas) return;
      drawnOn.add(canvas);
      if (!canvas.isConnected || !canvas.clientWidth || !canvas.clientHeight) return;
      var timeline = win.document.timeline;
      var at = timeline && timeline.currentTime != null ? timeline.currentTime : null;
      if (at === null || at === lastFrame) return;
      lastFrame = at;
      frames++;
      if (firstDraw === null) firstDraw = clock.now() - begun;
    };
    var observe = function (prototype, method) {
      if (!prototype || typeof prototype[method] !== 'function') return;
      var call = prototype[method];
      prototype[method] = function () {
        var value = call.apply(this, arguments);
        try {
          drew(this.canvas);
        } catch (e) {
          /* never in the game's way */
        }
        return value;
      };
    };
    var plain = win.CanvasRenderingContext2D && win.CanvasRenderingContext2D.prototype;
    ['fillRect', 'strokeRect', 'fillText', 'strokeText', 'drawImage', 'fill', 'stroke', 'putImageData'].forEach(function (method) {
      observe(plain, method);
    });
    [win.WebGLRenderingContext, win.WebGL2RenderingContext].forEach(function (kind) {
      ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements'].forEach(function (method) {
        observe(kind && kind.prototype, method);
      });
    });
    observe(win.GPUCanvasContext && win.GPUCanvasContext.prototype, 'getCurrentTexture');

    // A canvas drawn once and still since, as a puzzle's board is, or a title that waits for a key: one on the page with
    // more on it than a background of one colour. What WebGL and WebGPU drew cannot be read back, and counts as it is.
    var still = function () {
      var canvases = win.document.querySelectorAll('canvas');
      for (var i = 0; i < canvases.length; i++) {
        var canvas = canvases[i];
        if (!drawnOn.has(canvas) || !canvas.clientWidth || !canvas.clientHeight || !canvas.width || !canvas.height) continue;
        try {
          var plain = canvas.getContext('2d');
          if (!plain) return true;
          var dots = new Uint32Array(plain.getImageData(0, 0, canvas.width, canvas.height).data.buffer);
          for (var n = 1; n < dots.length; n++) if (dots[n] !== dots[0]) return true;
        } catch (e) {
          return true;   // a picture the page may show and not read: something is there
        }
      }
      return false;
    };

    // Words or a picture a player can see: a page drawn in HTML shows itself so.
    var shows = function () {
      var body = win.document.body;
      if (!body) return false;
      if (String(body.innerText || '').trim().length >= 2) return true;
      var media = win.document.querySelectorAll('img, svg, video');
      for (var i = 0; i < media.length; i++) {
        var box = media[i].getBoundingClientRect();
        if (box.width >= 16 && box.height >= 16) return true;
      }
      return false;
    };
    var failed = function (message) {
      if (!outcome && !firstError) firstError = { message: String(message || 'Error').slice(0, 300), at: clock.now() - begun };
    };
    // A script's error (an ErrorEvent), never a file that did not load; and a promise nobody caught, but for a sound
    // the browser would not play before a tap, which every game meets and none is broken by.
    var onError = function (e) {
      if (win.ErrorEvent && e instanceof win.ErrorEvent) failed(e.message);
    };
    var onRejection = function (e) {
      var reason = e && e.reason;
      if (reason && (reason.name === 'NotAllowedError' || reason.name === 'AbortError')) return;
      failed(reason && reason.message ? reason.message : reason);
    };

    // The answer goes once the hub's page has asked for it, and once it is known.
    var send = function () {
      if (sent || !outcome || !host) return;
      sent = true;
      var ms = outcome === 'started' ? (firstDraw !== null ? firstDraw : firstShow) : visible;
      try {
        parent.postMessage({ hubFrame: 'start-result', id: id, outcome: outcome, ms: Math.round(ms || 0), error: firstError ? firstError.message : null }, host);
      } catch (e) {
        /* the page went away */
      }
    };
    var tick = function () {
      if (outcome) return;
      var now = clock.now();
      if (!win.document.hidden && painted !== null && now - painted < 500) visible += now - lastTick;
      lastTick = now;
      if (firstShow === null && shows()) firstShow = now - begun;
      var showed = firstShow !== null && (!firstError || firstError.at > firstShow);
      if (frames >= START_FRAMES || showed) outcome = 'started';
      else if (visible >= START_MS) outcome = firstError ? 'error' : still() ? 'started' : 'blank';
      if (outcome) return send();
      win.setTimeout(tick, 250);
    };
    var onAsk = function (e) {
      var m = e.data;
      if (host || e.source !== parent || !m || m.hubFrame !== 'start-check' || m.id !== id) return;
      if (!hubOrigin(e.origin)) return;
      host = e.origin;
      send();
    };
    var listenStart = function () {
      win.addEventListener('error', onError, true);
      win.addEventListener('unhandledrejection', onRejection);
      win.addEventListener('message', onAsk);
    };
    listenStart();
    win.requestAnimationFrame(paint);
    win.setTimeout(tick, 250);
    post({ hubFrame: 'start-ready', id: id });
    return listenStart;
  }

  /** A number held to 0–1; anything that is not a number gives `fallback`. */
  var unit = function (n, fallback) {
    if (typeof n !== 'number' || !isFinite(n)) return fallback;
    return n < 0 ? 0 : n > 1 ? 1 : n;
  };

  /* --- the mouse and touches: the hub's bar comes back -------------------- */

  var woke = 0;
  var wake = function () {
    var now = Date.now();
    if (now - woke < 250) return;
    woke = now;
    post({ hubFrame: 'wake' });
  };
  var onMouse = function (e) {
    // A game holding the pointer (mouse look) moves it nowhere: clientY stays where the lock began.
    if (win.document && win.document.pointerLockElement) return;
    if (e.clientY < 90) wake();
  };
  var onTouch = function (e) {
    var touch = e.touches && e.touches[0];
    if (touch && touch.clientY < 90) wake();
  };

  /* --- optional, one-shot launch milestones ------------------------------ */

  // Only the hub can ask, after the loading card lifts. No keys, buttons,
  // positions or timestamps go in these messages. A first gesture can be
  // in a menu. Only the game can say when it hands control to its player.
  var launchInput = false;
  var launchPlay = false;
  var padReleased = false;
  var gameLive = false;
  var launchEnded = false;
  function firstInput() {
    if (!launchInput || win.document.hidden) return;
    launchInput = false;
    listenLaunch();
    post({ hubFrame: 'launch-input' });
  }
  function gesture(e) {
    if (!e.isTrusted || e.repeat || e.metaKey || e.altKey || e.ctrlKey) return;
    if (e.type === 'keydown' && /^(?:Alt|Meta|Control|Shift|Tab|Escape|CapsLock)$/.test(e.key)) return;
    if (e.type === 'pointerdown' && (e.button !== 0 || !e.isPrimary)) return;
    firstInput();
  }
  function playing() {
    // A game may hand over control before its last asset loads. Remember
    // just that state, with no timing or message until the hub opts in.
    gameLive = true;
    win.removeEventListener('52in1:playing', playing);
    if (!launchPlay || win.document.hidden) return;
    launchPlay = false;
    // Finish the turn that enabled controls and allow a frame to draw.
    // The game may still be doing work after announcing the transition.
    win.requestAnimationFrame(function () {
      win.requestAnimationFrame(function () {
        if (!launchEnded && !win.document.hidden) post({ hubFrame: 'launch-play' });
      });
    });
  }
  function listenLaunch() {
    var input = launchInput ? 'addEventListener' : 'removeEventListener';
    win[input]('pointerdown', gesture, true);
    win[input]('keydown', gesture, true);
  }

  /* --- opt-in play clock, independent of the launch timer ---------------- */

  function hubOrigin(origin) {
    var local = ['localhost', '127.0.0.1'].indexOf(win.location.hostname) !== -1;
    return origin === 'https://52in1.com' || local && /^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(origin);
  }
  var activity = null;
  function followActivity(origin) {
    // A key or touch exists here only until it lifts. Multiple fingers form
    // one continuous hold. Menu buttons cannot carry into a race.
    var held = new Set(), phase = 'loading', padDown = null, motion = -Infinity;
    function say(kind) {
      parent.postMessage({ hubFrame: 'activity', kind: kind }, origin);
    }
    function change(e) {
      if (e.detail === 'signal') return say('signal');
      if (!['loaded', 'pause', 'countdown', 'control'].includes(e.detail)) return;
      phase = e.detail;
      if (phase !== 'control') held.clear();
      say(phase);
    }
    function lost() {
      held.clear();
      padDown = null;
      say('lost');
    }
    function press(id) {
      if (win.document.hidden) return;
      if (phase !== 'control' && phase !== 'countdown') return say('tap');
      if (!held.size) say('down');
      held.add(id);
    }
    function release(id) {
      if (held.delete(id) && !held.size) say('up');
    }
    function gesture(e) {
      if (!e.isTrusted) return;
      if (e.type === 'mousemove') {
        if (win.document.pointerLockElement && (e.movementX || e.movementY) && clock.now() - motion > 80) {
          motion = clock.now();
          say('tap');
        }
        return;
      }
      if (e.type === 'keydown') {
        if (e.repeat || e.metaKey || e.altKey || e.ctrlKey || /^(Alt|Meta|Control|Tab|Escape|CapsLock)$/.test(e.key) || e.code === 'KeyM') return;
        press(e.code || e.key);
      } else if (e.type === 'keyup') release(e.code || e.key);
      else if (e.type === 'pointerdown') {
        if (e.button === 0 && !e.target?.closest?.('.control.pause')) press(e.pointerId);
      } else release(e.pointerId);
    }
    var events = ['keydown', 'keyup', 'pointerdown', 'pointerup', 'pointercancel', 'lostpointercapture', 'mousemove'];
    function listen(method) {
      events.forEach(function (name) { win[method](name, gesture, true); });
      win[method]('52in1:activity', change);
      win[method]('blur', lost);
      win[method]('pagehide', lost);
    }
    listen('addEventListener');
    win.dispatchEvent(new win.Event('52in1:check'));
    return {
      stop: function () { listen('removeEventListener'); held.clear(); },
      pads: function (list) {
        var down = list.some(function (p) {
          return p.buttons.some(function (b, i) { return i < 16 && i !== 9 && b.pressed; }) ||
            p.mapping === 'standard' && p.axes.some(function (axis, i) { return i < 4 && Math.abs(axis) > 0.25; });
        });
        if (down && padDown === false && win.document.hasFocus()) press('pad');
        if (!down && padDown) release('pad');
        padDown = down;
      }
    };
  }

  /* --- the controller, as this frame sees it ------------------------------ */

  // The browser's own getGamepads, kept before motion aim (below) takes its
  // place: the hub hears the controller as it is. (hub-check tells the
  // companion's reads from the game's by readPads in the stack.)
  var navigatorProto = win.Navigator && win.Navigator.prototype;
  var padsAt = navigatorProto && typeof navigatorProto.getGamepads === 'function' ? navigatorProto : win.navigator;
  var browserPads = padsAt && padsAt.getGamepads;
  function readPads() {
    try {
      return (typeof browserPads === 'function' && browserPads.call(win.navigator)) || [];
    } catch (e) {
      return [];
    }
  }

  var wantPads = false;
  var raf = 0;
  var last = '';
  function pads() {
    var list = readPads();
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      if (!p || !p.connected) continue;
      out.push({
        id: p.id,
        index: p.index,
        mapping: p.mapping,
        connected: true,
        timestamp: p.timestamp,
        axes: Array.prototype.slice.call(p.axes),
        buttons: Array.prototype.map.call(p.buttons, function (b) {
          return { pressed: b.pressed, touched: b.touched, value: b.value };
        }),
      });
    }
    return out;
  }
  function tick() {
    raf = 0;
    if (!wantPads) return;
    var now = pads();
    if (activity) activity.pads(now);
    // The button that opened the game may still be held. Reuse this
    // existing poll, and require a release before a new press can count.
    if (launchInput) {
      var down = now.some(function (p) {
        return p.buttons.some(function (b, i) { return i < 16 && b.pressed; }) ||
          p.mapping === 'standard' && p.axes.some(function (axis, i) { return i < 4 && Math.abs(axis) > 0.55; });
      });
      if (down && padReleased && win.document.hasFocus()) firstInput();
      padReleased = !down;
    }
    var key = JSON.stringify(now.map(function (p) {
      return [p.index, p.axes.map(function (a) { return Math.round(a * 100); }), p.buttons.map(function (b) { return b.value; })];
    }));
    if (key !== last) {
      last = key;
      post({ hubFrame: 'pads', pads: now });
    }
    raf = win.requestAnimationFrame(tick);
  }

  /* --- the hush ------------------------------------------------------------ */

  var hushed = /[?&]aihub=1(&|$)/.test(win.location.search);
  var seenContexts = [];
  var seenMedia = [];
  var heldContexts = new Map();
  var heldMedia = new Set();
  // What has played out, was stopped or closed is let go as the next comes: the browser can free nothing that is kept here,
  // and Chrome plays only so many audio elements of a page at once. Played again, it is back on the list.
  var remember = function (list, thing) {
    for (var i = list.length - 1; i >= 0; i--) {
      var one = list[i];
      if (one.ended || (one.paused && !one.autoplay) || (one.context || one).state === 'closed') list.splice(i, 1);
    }
    if (thing && list.indexOf(thing) === -1) list.push(thing);
  };
  function holdContext(ctx) {
    if (!ctx || heldContexts.has(ctx)) return;
    var playing = ctx.state === 'running';
    var held = { playing: playing, wanted: false, suspending: null };
    heldContexts.set(ctx, held);
    // A suspend settles later: until then the context still says it is running.
    if (playing) held.suspending = ctx.suspend().catch(function () {});
  }
  function holdMedia(el) {
    if (!el || el.muted || heldMedia.has(el)) return;
    heldMedia.add(el);
    el.muted = true;
  }
  function holdPage() {
    try {
      var playing = win.document.querySelectorAll('audio, video');
      for (var i = 0; i < playing.length; i++) if (!playing[i].paused) holdMedia(playing[i]);
    } catch (e) {
      /* no document yet */
    }
  }
  function report() {
    post({ hubFrame: 'hushed', on: hushed, contexts: heldContexts.size, media: heldMedia.size });
  }
  // While hushed, what the page starts playing on its own (an autoplay element) is held too.
  var watch = 0;
  function watchPage(on) {
    win.clearInterval(watch);
    watch = on ? win.setInterval(holdPage, 500) : 0;
  }
  function hush(on) {
    watchPage(on);
    if (on === hushed) {
      if (on) holdPage();
      return report();
    }
    hushed = on;
    if (on) {
      seenContexts.forEach(holdContext);
      seenMedia.forEach(function (el) {
        if (!el.paused) holdMedia(el);
      });
      holdPage();
      return report();
    }
    heldContexts.forEach(function (held, ctx) {
      if (!held.playing && !held.wanted) return;
      var give = function () {
        if (!hushed && ctx.state === 'suspended') ctx.resume().catch(function () {});
      };
      // suspended: back now; its own suspend still on the way: once that settles, unless the hub
      // has hushed it again meanwhile
      if (ctx.state === 'suspended') give();
      else if (held.suspending) held.suspending.then(give);
    });
    heldMedia.forEach(function (el) {
      el.muted = false;
    });
    heldContexts.clear();
    heldMedia.clear();
    report();
  }

  /* --- the master volume, on everything the page plays --------------------- */

  var master = 1;
  var masters = typeof WeakMap === 'function' ? new WeakMap() : null;
  var gains = [];
  var Node = win.AudioNode && win.AudioNode.prototype;
  var Speakers = win.AudioDestinationNode;
  var Offline = win.OfflineAudioContext;
  var connect = Node && Node.connect;
  var disconnect = Node && Node.disconnect;
  /** A context's speakers: what the master gain goes in front of (never an offline render's). */
  function speakers(node) {
    try {
      return Boolean(Speakers && node instanceof Speakers && !(Offline && node.context instanceof Offline));
    } catch (e) {
      return false;
    }
  }
  /** The gain in front of `ctx`'s speakers, made the first time something is connected to them. */
  function masterOf(ctx) {
    var gain = masters.get(ctx);
    if (!gain) {
      gain = ctx.createGain();
      gain.gain.value = master;
      connect.call(gain, ctx.destination);
      masters.set(ctx, gain);
      remember(gains, gain);
    }
    return gain;
  }
  if (masters && Speakers && typeof connect === 'function' && typeof disconnect === 'function') {
    try {
      Node.connect = function (target) {
        if (!speakers(target)) return connect.apply(this, arguments);
        var args = Array.prototype.slice.call(arguments);
        args[0] = masterOf(target.context);
        connect.apply(this, args);
        return target;
      };
      Node.disconnect = function (target) {
        if (!arguments.length || !speakers(target) || !masters.has(target.context)) return disconnect.apply(this, arguments);
        var args = Array.prototype.slice.call(arguments);
        args[0] = masters.get(target.context);
        return disconnect.apply(this, args);
      };
    } catch (e) {
      /* a browser that keeps them: the game plays at its own volume */
    }
  }

  // An audio or video element plays at the volume the game set times the master; the game reads back its own.
  var Media = win.HTMLMediaElement && win.HTMLMediaElement.prototype;
  var volume = Media && Object.getOwnPropertyDescriptor(Media, 'volume');
  var asked = masters && volume && volume.get && volume.set ? new WeakMap() : null;
  if (asked) {
    try {
      Object.defineProperty(Media, 'volume', {
        configurable: true,
        enumerable: volume.enumerable,
        get: function () {
          return asked.has(this) ? asked.get(this) : volume.get.call(this);
        },
        set: function (value) {
          var n = Number(value);
          // Out of range: the browser's own error, as without the companion.
          if (!(n >= 0 && n <= 1)) return volume.set.call(this, value);
          asked.set(this, n);
          remember(seenMedia, this);
          volume.set.call(this, n * master);
        },
      });
    } catch (e) {
      asked = null;
    }
  }
  function mediaVolume(el) {
    if (!asked || !el) return;
    try {
      if (!asked.has(el)) asked.set(el, volume.get.call(el));
      volume.set.call(el, asked.get(el) * master);
    } catch (e) {
      /* not a media element after all */
    }
  }
  function setMaster(level) {
    if (level === master) return;
    master = level;
    for (var i = gains.length - 1; i >= 0; i--) {
      var gain = gains[i];
      try {
        if (gain.context.state === 'closed') gains.splice(i, 1);
        else gain.gain.setTargetAtTime(level, gain.context.currentTime, 0.03);
      } catch (e) {
        gain.gain.value = level;
      }
    }
    seenMedia.forEach(mediaVolume);
    try {
      var all = win.document.querySelectorAll('audio, video');
      for (var j = 0; j < all.length; j++) mediaVolume(all[j]);
    } catch (e) {
      /* no document yet */
    }
  }

  /* --- the vibration, on every rumble -------------------------------------- */

  var rumble = 1;
  var Haptic = win.GamepadHapticActuator && win.GamepadHapticActuator.prototype;
  var FORCES = ['strongMagnitude', 'weakMagnitude', 'leftTrigger', 'rightTrigger'];
  function scaled(params) {
    if (!params || typeof params !== 'object' || rumble >= 1) return params;
    var out = {};
    for (var key in params) out[key] = params[key];
    FORCES.forEach(function (key) {
      if (typeof out[key] === 'number') out[key] *= rumble;
    });
    return out;
  }
  try {
    if (Haptic && typeof Haptic.playEffect === 'function') {
      var playEffect = Haptic.playEffect;
      Haptic.playEffect = function (type, params) {
        if (rumble <= 0) return Promise.resolve('complete');
        return playEffect.call(this, type, scaled(params));
      };
    }
    if (Haptic && typeof Haptic.pulse === 'function') {
      var pulse = Haptic.pulse;
      Haptic.pulse = function (value, duration) {
        if (rumble <= 0) return Promise.resolve(true);
        return pulse.call(this, Number(value) * rumble, duration);
      };
    }
    // A phone's own has no strength to scale: it is on or off.
    var phone = navigatorProto && typeof navigatorProto.vibrate === 'function' ? navigatorProto.vibrate : null;
    if (phone) {
      navigatorProto.vibrate = function () {
        return rumble <= 0 || phone.apply(this, arguments);
      };
    }
  } catch (e) {
    /* rumble as the game asks */
  }

  try {
    // Each source node's start() says which context is the game's. In Chromium a buffer source,
    // an oscillator and a constant source each have a start() of their own, which never calls
    // AudioScheduledSourceNode's, so each of those is wrapped as well.
    var wrapStart = function (proto) {
      if (!proto || !Object.prototype.hasOwnProperty.call(proto, 'start') || typeof proto.start !== 'function') return;
      var start = proto.start;
      proto.start = function () {
        remember(seenContexts, this.context);
        if (hushed) holdContext(this.context);
        return start.apply(this, arguments);
      };
    };
    ['AudioScheduledSourceNode', 'AudioBufferSourceNode', 'OscillatorNode', 'ConstantSourceNode'].forEach(function (name) {
      wrapStart(win[name] && win[name].prototype);
    });
    ['AudioContext', 'webkitAudioContext'].forEach(function (name) {
      var proto = win[name] && win[name].prototype;
      if (!proto || typeof proto.resume !== 'function') return;
      var resume = proto.resume;
      proto.resume = function () {
        if (hushed && heldContexts.has(this)) {
          heldContexts.get(this).wanted = true;
          return Promise.resolve();
        }
        return resume.apply(this, arguments);
      };
    });
    if (Media && typeof Media.play === 'function') {
      var play = Media.play;
      Media.play = function () {
        remember(seenMedia, this);
        mediaVolume(this);
        if (hushed) holdMedia(this);
        return play.apply(this, arguments);
      };
    }
  } catch (e) {
    /* a browser without these: nothing to hold */
  }

  /* --- the player's settings, for the game: window.AIHubSettings ----------- */

  var KEY = 'ai-hub:settings';
  var keeper = shared;
  // A game on the hub's own address (pnpm dev, a local run) keeps nothing: the
  // hub's page would hear every write, as a storage event of its own.
  try {
    if (parent.location.href) keeper = null;
  } catch (e) {
    /* the games' own address: the hub cannot be read from here */
  }
  var kept = null;
  function target() {
    try {
      if (typeof win.EventTarget === 'function') return new win.EventTarget();
    } catch (e) {
      /* an old browser: the plain list below */
    }
    var fns = [];
    return {
      addEventListener: function (type, fn) {
        if (type === 'change' && typeof fn === 'function' && fns.indexOf(fn) === -1) fns.push(fn);
      },
      removeEventListener: function (type, fn) {
        var at = fns.indexOf(fn);
        if (at !== -1) fns.splice(at, 1);
      },
      dispatchEvent: function (event) {
        fns.slice().forEach(function (fn) {
          try {
            fn(event);
          } catch (e) {
            /* the game's own listener */
          }
        });
        return true;
      },
    };
  }

  var api = target();
  api.version = 1;
  api.music = 1;
  api.effects = 1;
  api.vibration = 1;
  api.mic = false;
  api.micLater = false;
  api.muted = false;
  var pad = { connected: false, lightbar: false, triggers: false, motion: false, touchpad: false, speaker: false, aim: false };
  api.dualsense = pad;

  var settle;
  var settled = new Promise(function (resolve) {
    settle = resolve;
  });
  if (win.setTimeout) win.setTimeout(function () { settle(); }, 1500);

  /* The motion and touches, sent by the hub once a frame after the game first reads them. */
  var still = function () {
    return { gyro: { x: 0, y: 0, z: 0 }, accel: { x: 0, y: 0, z: 0 }, touches: [] };
  };
  var motion = still();
  var clock = win.performance && typeof win.performance.now === 'function' ? win.performance : Date;
  var motionAt = -Infinity;
  var reading = false;
  /**
   * When the game last read the motion itself: while it does, it aims with it
   * as it likes and motion aim leaves its stick alone. A game that stops (a
   * gyro aim of its own turned off) gives the stick back half a second later.
   */
  var ownAt = -Infinity;
  var OWN_STALE = 500;
  /** The player's Motion aim, while the extras are on. */
  var aimOn = false;
  var aiming = function () {
    return aimOn && clock.now() - ownAt > OWN_STALE;
  };
  var wanting = false;
  /** Tell the hub whether to send the motion: while the game reads it, or motion aim needs it. */
  function want() {
    var next = reading || aiming();
    if (next === wanting) return;
    wanting = next;
    post({ hubFrame: 'ds-want', input: next });
  }
  function read(field) {
    reading = true;
    if (field !== 'touches') ownAt = clock.now();
    want();
    return motion[field];
  }
  Object.defineProperty(pad, 'gyro', { enumerable: true, get: function () { return read('gyro'); } });
  Object.defineProperty(pad, 'accel', { enumerable: true, get: function () { return read('accel'); } });
  Object.defineProperty(pad, 'touches', { enumerable: true, get: function () { return read('touches'); } });

  /* --- motion aim: the DualSense's turns on its right stick ---------------- */

  // Turning the controller left or right moves the stick left or right, and
  // tipping its front up or down moves it up or down, the faster the further.
  var AIM_STILL = 4; // degrees a second: a hand holding still, and what calibration leaves
  var AIM_FULL = 150; // degrees a second beyond that: the stick all the way over
  var AIM_FLOOR = 0.2; // where a turn starts the stick: past the dead zone most games keep (0.12 to 0.18)
  var AIM_STALE = 250; // milliseconds without the hub's word: the controller is still
  var DUALSENSE = /dualsense|054c.*(0ce6|0df2)/i;
  function turn(speed) {
    var past = Math.abs(speed) - AIM_STILL;
    if (!(past > 0)) return 0;
    var push = AIM_FLOOR + (1 - AIM_FLOOR) * Math.min(1, past / AIM_FULL);
    return speed < 0 ? -push : push;
  }
  var axis = function (n) {
    return n < -1 ? -1 : n > 1 ? 1 : n;
  };
  /** `p` with the turns on its right stick: the browser's own pad behind it, every other part as it is. */
  function aimed(p) {
    if (clock.now() - motionAt > AIM_STALE) return p;
    var x = turn(-motion.gyro.y);
    var y = turn(-motion.gyro.x);
    if (!x && !y) return p;
    var axes = Array.prototype.slice.call(p.axes);
    if (axes.length < 4) return p;
    axes[2] = axis(axes[2] + x);
    axes[3] = axis(axes[3] + y);
    // A game that waits for the pad's timestamp to move sees the turn as new.
    var at = clock === Date ? -Infinity : motionAt;
    return new Proxy(p, {
      get: function (real, key) {
        if (key === 'axes') return axes;
        if (key === 'timestamp') return Math.max(real.timestamp, at);
        return Reflect.get(real, key);
      },
    });
  }

  /* --- something of the hub's over the game -------------------------------- */

  var covered = false;
  /** The buttons down as it went, by pad and button (the one that closed it among them): up for the game until they have come up. */
  var down = {};
  var unheard = function (e) { e.stopImmediatePropagation(); };
  function cover(on) {
    if (on === covered) return;
    covered = on;
    down = {};
    ['keydown', 'keypress'].forEach(function (type) { win[on ? 'addEventListener' : 'removeEventListener'](type, unheard, true); });
    if (on) return void (win.document.pointerLockElement && win.document.exitPointerLock());
    pads().forEach(function (p) {
      p.buttons.forEach(function (b, i) { if (b.pressed) down[p.index + ':' + i] = true; });
    });
  }
  /** `p` as the game may see it: at rest while it is covered, and after that without the buttons still down since. */
  function seen(p) {
    if (!p || !(covered || Object.keys(down).length)) return p;
    var buttons = Array.prototype.map.call(p.buttons, function (b, i) {
      if (!b.pressed) delete down[p.index + ':' + i];
      return covered || down[p.index + ':' + i] ? { pressed: false, touched: false, value: 0 } : b;
    });
    var axes = covered ? Array.prototype.map.call(p.axes, function () { return 0; }) : p.axes;
    return new Proxy(p, {
      get: function (real, key) { return key === 'buttons' ? buttons : key === 'axes' ? axes : Reflect.get(real, key); },
    });
  }

  if (typeof browserPads === 'function' && typeof Proxy === 'function' && typeof Reflect === 'object') {
    try {
      var was = Object.getOwnPropertyDescriptor(padsAt, 'getGamepads');
      Object.defineProperty(padsAt, 'getGamepads', {
        configurable: true,
        enumerable: was ? was.enumerable : true,
        writable: true,
        value: function getGamepads() {
          var list = browserPads.apply(this, arguments);
          var aims = aiming() && !covered;
          if (!list || !(aims || covered || Object.keys(down).length)) return list;
          var out = [];
          var done = !aims;
          for (var i = 0; i < list.length; i++) {
            var p = seen(list[i]);
            if (!done && p && p.connected && p.mapping === 'standard' && DUALSENSE.test(p.id)) {
              done = true;
              out.push(aimed(p));
            } else out.push(p);
          }
          return out;
        },
      });
    } catch (e) {
      /* the browser keeps its own: no motion aim */
    }
  }

  var light;
  pad.light = function (colour) {
    var next = typeof colour === 'string' && /^#[0-9a-f]{6}$/i.test(colour) ? colour.toLowerCase() : null;
    if (next === light) return;
    light = next;
    post({ hubFrame: 'ds-light', colour: next });
  };
  var effects = {};
  pad.trigger = function (which, effect) {
    if (which !== 'left' && which !== 'right' && which !== 'both') return;
    var next = null;
    if (effect && typeof effect === 'object' && typeof effect.kind === 'string' && effect.kind !== 'off') {
      next = { kind: effect.kind };
      ['from', 'to', 'strength', 'frequency'].forEach(function (key) {
        if (typeof effect[key] === 'number' && isFinite(effect[key])) next[key] = effect[key];
      });
    }
    var key = JSON.stringify(next);
    var sides = which === 'both' ? ['left', 'right'] : [which];
    if (sides.every(function (side) { return effects[side] === key; })) return;
    sides.forEach(function (side) {
      effects[side] = key;
    });
    post({ hubFrame: 'ds-trigger', which: which, effect: next });
  };

  /** The DualSense's own input or output among the browser's devices, which it names only once the microphone is allowed. */
  function controllerDevice(kind) {
    var devices = win.navigator.mediaDevices;
    if (!devices || !devices.enumerateDevices) return Promise.resolve(null);
    return devices.enumerateDevices().then(function (list) {
      for (var i = 0; i < list.length; i++) if (list[i].kind === kind && /dualsense/i.test(list[i].label)) return list[i].deviceId;
      return null;
    }, function () {
      return null;
    });
  }

  /** A node in the game's `context` that plays from the DualSense's speaker, or null. */
  pad.openSpeaker = function (context) {
    return settled.then(function () {
      if (!pad.speaker || !context || typeof context.createMediaStreamDestination !== 'function' || !win.Audio) return null;
      return controllerDevice('audiooutput').then(function (id) {
        if (!id) return null;
        var out = context.createMediaStreamDestination();
        var el = new win.Audio();
        if (typeof el.setSinkId !== 'function') return null;
        el.srcObject = out.stream;
        return el.setSinkId(id).then(function () {
          var playing = el.play();
          if (playing && playing.catch) playing.catch(function () {});
          return out;
        });
      });
    }).then(null, function () {
      return null;
    });
  };

  var streams = [];
  function quiet() {
    streams.forEach(function (stream) {
      stream.getAudioTracks().forEach(function (track) {
        track.enabled = api.mic && !api.muted; // (the microphone taken back in Settings, or muted: silent at once)
      });
    });
  }
  /** A microphone stream, the DualSense's when one is plugged in, once the player allowed games the microphone; else null. */
  api.openMicrophone = function () {
    return settled.then(function () {
      var devices = win.navigator.mediaDevices;
      if (!api.mic || !devices || !devices.getUserMedia) return null;
      return controllerDevice('audioinput').then(function (id) {
        return devices.getUserMedia({ audio: id ? { deviceId: { exact: id } } : true });
      }).then(function (stream) {
        streams.push(stream);
        quiet();
        return stream;
      });
    }).then(null, function () {
      return null;
    });
  };

  var shown = '';
  function view() {
    return JSON.stringify([api.music, api.effects, api.vibration, api.mic, api.micLater, api.muted, pad.connected, pad.lightbar, pad.triggers, pad.motion, pad.touchpad, pad.speaker, pad.aim]);
  }
  /** The hub's word, made the game's: the master and the vibration applied here, the rest on AIHubSettings. */
  function apply(settings, tell) {
    if (!settings || typeof settings !== 'object') return;
    var volumes = settings.volume || {};
    setMaster(unit(volumes.master, 1));
    rumble = unit(settings.vibration, 1);
    api.music = unit(volumes.music, 1);
    api.effects = unit(volumes.effects, 1);
    api.vibration = rumble;
    api.mic = settings.mic === true;
    api.micLater = settings.micLater === true;
    api.muted = settings.muted === true;
    var ds = settings.dualsense && typeof settings.dualsense === 'object' ? settings.dualsense : null;
    pad.connected = Boolean(ds);
    pad.lightbar = Boolean(ds && ds.lightbar);
    pad.triggers = Boolean(ds && Number(ds.triggers) > 0);
    pad.motion = Boolean(ds);
    pad.touchpad = Boolean(ds);
    pad.speaker = Boolean(ds && ds.speaker);
    pad.aim = Boolean(ds && ds.aim === true);
    aimOn = pad.aim;
    if (!ds) {
      motion = still();
      motionAt = -Infinity;
    }
    want();
    quiet();
    var now = view();
    if (now === shown) return;
    shown = now;
    if (!tell) return;
    var event;
    try {
      event = new win.Event('change');
    } catch (e) {
      event = { type: 'change' };
    }
    try {
      api.dispatchEvent(event);
    } catch (e) {
      /* the game's own listener */
    }
  }
  try {
    kept = keeper && keeper.getItem(KEY);
    apply(JSON.parse(kept), false);
  } catch (e) {
    /* nothing kept yet */
  }
  win.AIHubSettings = api;

  /* --- the hub's word ------------------------------------------------------ */

  if (hushed) watchPage(true);
  var onMessage = function (event) {
    if (event.source !== parent) return;
    var m = event.data;
    if (!m || typeof m !== 'object' || !m.hubFrame) return;
    if (m.hubFrame === 'launch' && !launchEnded) {
      launchInput = m.on === true;
      launchPlay = launchInput && m.supportsPlay === true;
      launchEnded = !launchInput;
      padReleased = false;
      listenLaunch();
      if (!launchPlay) win.removeEventListener('52in1:playing', playing);
      else if (gameLive) playing();
    } else if (m.hubFrame === 'activity' && hubOrigin(event.origin)) {
      if (activity) activity.stop();
      activity = m.on === true ? followActivity(event.origin) : null;
    } else if (m.hubFrame === 'pads') {
      wantPads = Boolean(m.want);
      last = '';
      if (wantPads && !raf) raf = win.requestAnimationFrame(tick);
    } else if (m.hubFrame === 'hush') hush(Boolean(m.on));
    else if (m.hubFrame === 'save-now' && storage) storage.last();
    else if (m.hubFrame === 'save-own' && storage) storage.mine(m.since);
    else if (m.hubFrame === 'cover') cover(Boolean(m.on));
    else if (m.hubFrame === 'settings') {
      apply(m.settings, true);
      settle();
      try {
        var text = JSON.stringify(m.settings);
        if (keeper && text !== kept) keeper.setItem(KEY, (kept = text));
      } catch (e) {
        /* kept for this page only */
      }
    } else if (m.hubFrame === 'ds-input' && pad.connected) {
      motionAt = clock.now();
      var n = function (list, i) {
        var value = list && Number(list[i]);
        return isFinite(value) ? value : 0;
      };
      motion = {
        gyro: { x: n(m.gyro, 0), y: n(m.gyro, 1), z: n(m.gyro, 2) },
        accel: { x: n(m.accel, 0), y: n(m.accel, 1), z: n(m.accel, 2) },
        touches: (Array.isArray(m.touches) ? m.touches : []).slice(0, 2).map(function (t) {
          return { id: n(t, 0), x: unit(t && t[1], 0), y: unit(t && t[2], 0) };
        }),
      };
    }
  };

  /* --- the window's listeners, kept through a page written anew ----------- */

  // A game that writes its page anew (document.open, as my-3D2dge's play
  // file opens each of its games; or document.write or writeln once the page
  // has loaded, which open it themselves, past this wrapper) has the browser
  // erase every listener on its window: the companion's are added again as
  // open(), write() or writeln() returns, so the hub's word still reaches the
  // game. Adding one that is still there does nothing (a write while the page
  // is still parsing erases nothing).
  // A leaving can be called off (a question on the way out, a link that opened a mail): a page still here a second later stayed.
  var onLeaving = function (event) {
    storage.leaving();
    if (event.type === 'beforeunload') win.setTimeout(storage.stayed, 1000);
  };
  var onHidden = function () {
    if (win.document.hidden) storage.hidden();
  };
  function listen() {
    win.addEventListener('mousemove', onMouse, { passive: true, capture: true });
    win.addEventListener('touchstart', onTouch, { passive: true, capture: true });
    win.addEventListener('message', onMessage);
    if (!launchEnded && !gameLive) win.addEventListener('52in1:playing', playing);
    if (launchInput) listenLaunch();
    if (startListen) startListen();
    if (!storage) return;
    win.addEventListener('beforeunload', onLeaving);
    win.addEventListener('pagehide', onLeaving);
    win.addEventListener('pageshow', storage.stayed);
    win.addEventListener('visibilitychange', onHidden, true);
  }
  listen();
  try {
    var docProto = win.Document && win.Document.prototype;
    var open = docProto && docProto.open;
    if (typeof open === 'function') {
      docProto.open = function () {
        var opened = open.apply(this, arguments);
        // (with three arguments it is window.open: the page stays as it is)
        if (this === win.document && arguments.length < 3) listen();
        return opened;
      };
    }
    ['write', 'writeln'].forEach(function (name) {
      var own = docProto && docProto[name];
      if (typeof own !== 'function') return;
      docProto[name] = function () {
        var done = own.apply(this, arguments);
        if (this === win.document) listen();
        return done;
      };
    });
  } catch (e) {
    /* the browser keeps its own: such a game loses the hub's word */
  }
  post({ hubFrame: 'hello' });
})(window);
