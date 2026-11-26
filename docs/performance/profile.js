// Run with playwright-cli run-code --filename (see the accompanying report).
// Each group gets its own disposable browser context and IndexedDB.
async (page) => {
  const [url, group = 'draw'] = page.url().split('#');
  const context = await page.context().browser().newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: group === 'view2' || group === 'verify2' ? 2 : 1, serviceWorkers: 'block',
  });
  try {
    const tab = await context.newPage();
    const errors = [];
    tab.on('pageerror', error => errors.push(error.message));
    if (!['storage', 'encoding', 'verify', 'verify2'].includes(group)) {
      await tab.route(url, async route => {
        const response = await route.fetch();
        const html = (await response.text()).replace('<drawing-app ', '<drawing-app embedded ');
        await route.fulfill({ response, body: html });
      });
    }
    await tab.addInitScript(() => {
      const stats = window.benchCounts = { pixels: 0, reads: 0, readMs: 0, transactions: 0 };
      const proto = CanvasRenderingContext2D.prototype;
      const read = proto.getImageData;
      proto.getImageData = function (...args) {
        stats.pixels += args[2] * args[3];
        stats.reads++;
        const start = performance.now();
        const result = read.apply(this, args);
        stats.readMs += performance.now() - start;
        return result;
      };
      const transaction = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (...args) {
        stats.transactions++;
        return transaction.apply(this, args);
      };
      window.benchReady = customElements.whenDefined('drawing-app').then(async () => {
        const app = document.querySelector('drawing-app');
        await app.whenReady();
        return performance.now();
      });
    });
    await tab.goto(url);
    const initialReady = await tab.evaluate(() => window.benchReady);
    const nextFrame = () => tab.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const rows = [];
    const sample = (name, result) => rows.push({ name, ...result });
    const fixture = async (w, h, layers = 1) => {
      await tab.evaluate(async ([w, h, layers]) => {
        const app = document.querySelector('drawing-app');
        await app.newDocument(w, h);
        const c = app.canvas;
        for (let i = 1; i < layers; i++) {
          c.ctx.addLayer();
          const ctx = app._state.layers[i].canvas.getContext('2d');
          ctx.fillStyle = 'rgba(60,100,160,0.45)';
          ctx.fillRect(i * 4, i * 8, w / 2, h / 2);
        }
        c.setHistory([], -1);
        await app.updateComplete;
        await c.updateComplete;
      }, [w, h, layers]);
      await nextFrame();
    };
    const action = async (name, args = null) => tab.evaluate(async ([name, args]) => {
      const a = document.querySelector('drawing-app');
      const c = a.canvas;
      const prior = { ...window.benchCounts };
      const start = performance.now();
      let value;
      let pending;
      switch (name) {
        case 'tool':
          c.ctx.setTool(args);
          break;
        case 'wetness':
          c.ctx.setBrushInk({ wetness: args });
          break;
        case 'color':
          c.ctx.setStrokeColor(args);
          break;
        case 'commitText':
          c.commitPendingText();
          break;
        case 'merge':
          c.ctx.mergeLayerDown(a._state.activeLayerId);
          break;
        case 'undo':
          c.undo();
          break;
        case 'save':
          pending = a._save(true);
          break;
        case 'export':
          pending = a.exportImage({ type: 'image/png' });
          break;
        case 'island': {
          const ctx = a._state.layers[0].canvas.getContext('2d');
          ctx.fillStyle = '#111';
          ctx.fillRect(a._state.documentWidth / 2 - 32, a._state.documentHeight / 2 - 32, 64, 64);
          c.composite();
          break;
        }
        default: throw new Error('Unknown action ' + name);
      }
      const sync = performance.now() - start;
      if (pending) value = await pending;
      const wall = performance.now() - start;
      if (name === 'save' && (a._dirty || a._saveFailed)) throw new Error('Save did not finish');
      const stats = window.benchCounts;
      const entry = c.getHistory()[c.getHistoryIndex()];
      return {
        sync, wall, reads: stats.reads - prior.reads, pixels: stats.pixels - prior.pixels,
        readMs: stats.readMs - prior.readMs,
        tx: stats.transactions - prior.transactions, pngBytes: value?.size,
        entry: entry?.type, patch: entry?.type === 'patch' ? [entry.before.width, entry.before.height] : undefined,
        historyBytes: entry?.type === 'merge'
          ? [...entry.beforeLayers, ...entry.afterLayers].reduce((n, l) => n + l.imageData.data.byteLength, 0)
          : undefined,
      };
    }, [name, args]);
    // Surround Lit's already-installed listener on the actual input canvas. Browser dispatch
    // and paint after the event are outside this interval. Read counters use the same interval.
    await tab.evaluate(() => {
      const c = document.querySelector('drawing-app').canvas;
      window.benchEvents = {};
      let fillStart;
      c.addEventListener('composited', () => {
        if (fillStart !== undefined && !c.fillPending) {
          window.benchEvents.fillWall = performance.now() - fillStart;
          fillStart = undefined;
        }
      });
      for (const type of ['pointerdown', 'pointerup']) {
        let start, prior;
        c.mainCanvas.addEventListener(type, () => {
          prior = { ...window.benchCounts };
          start = performance.now();
          if (type === 'pointerdown' && c.ctx.state.activeTool === 'fill') fillStart = start;
        }, true);
        c.mainCanvas.addEventListener(type, () => {
          const stats = window.benchCounts;
          window.benchEvents[type] = {
            sync: performance.now() - start, pixels: stats.pixels - prior.pixels, reads: stats.reads - prior.reads,
          };
        });
      }
    });
    const center = () => tab.evaluate(() => {
      const a = document.querySelector('drawing-app');
      const c = a.canvas;
      const r = c.mainCanvas.getBoundingClientRect();
      const v = c.getViewport();
      return [r.x + v.panX + a._state.documentWidth * v.zoom / 2, r.y + v.panY + a._state.documentHeight * v.zoom / 2];
    });
    const press = async () => {
      const [x, y] = await center();
      await tab.mouse.click(x, y);
      await tab.waitForFunction(() => !document.querySelector('drawing-app').canvas.fillPending);
      return tab.evaluate(() => {
        const c = document.querySelector('drawing-app').canvas;
        const entry = c.getHistory()[c.getHistoryIndex()];
        return { ...window.benchEvents, index: c.getHistoryIndex(), patch: entry?.type === 'patch' ? [entry.before.width, entry.before.height] : undefined };
      });
    };
    const colors = ['#1155aa', '#ee5533'];
    if (group === 'draw') {
      for (const size of [1024, 2048, 4096]) {
        for (const tool of ['dry', 'wet', 'text', 'island', 'fill']) {
          await fixture(size, size);
          await action('tool', tool === 'island' || tool === 'fill' ? 'fill' : tool === 'text' ? 'text' : 'pencil');
          if (tool === 'dry' || tool === 'wet') await action('wetness', tool === 'wet' ? 0.91 : 0);
          if (tool === 'island') await action('island');
          for (let i = 0; i < 6; i++) {
            await action('color', colors[i % 2]);
            await nextFrame();
            const click = await press();
            let result = click.pointerdown;
            if (tool === 'text') {
              await tab.keyboard.insertText('K');
              result = await action('commitText');
            } else if (tool === 'dry' || tool === 'wet') {
              result = { ...result, up: click.pointerup.sync, upPixels: click.pointerup.pixels };
            }
            const patch = tool === 'text' ? result.patch : click.patch;
            if (!patch || (tool === 'fill' && patch[0] !== size) || (tool === 'island' && patch[0] !== 64))
              throw new Error('Missing or unexpected ' + tool + ' history patch: ' + patch);
            if (i) sample(tool + '/' + size, { ...result, patch, fillWall: tool === 'fill' || tool === 'island' ? click.fillWall : undefined });
          }
        }
      }
    } else if (group === 'layers') {
      for (const [size, layers] of [[1024, 2], [1024, 8], [2048, 2], [2048, 8]]) {
        for (let i = 0; i < 6; i++) {
          await fixture(size, size, layers);
          const merged = await action('merge');
          if (merged.entry !== 'merge') throw new Error('Missing merge entry');
          const undo = await action('undo');
          if (i) {
            sample('merge/' + size + '/' + layers, merged);
            sample('undo/' + size + '/' + layers, undo);
          }
        }
      }
    } else if (group === 'storage') {
      for (const [size, layers] of [[1024, 1], [2048, 1], [2048, 4], [4096, 1]]) {
        await fixture(size, size, layers);
        await action('save');
        for (let i = 0; i < 6; i++) {
          await action('color', colors[i % 2]);
          const setting = await action('save');
          const stroke = await press();
          if (!stroke.patch) throw new Error('Missing persisted stroke');
          const edit = await action('save');
          const png = await action('export');
          if (i) {
            sample('setting/' + size + '/' + layers, setting);
            sample('edit/' + size + '/' + layers, edit);
            sample('export/' + size + '/' + layers, png);
          }
        }
        for (let i = 0; i < 6; i++) {
          await tab.reload();
          const ready = await tab.evaluate(async () => {
            const wall = await window.benchReady;
            const a = document.querySelector('drawing-app');
            return { wall, pixels: window.benchCounts.pixels, layers: a._state.layers.length, entries: a.canvas.getHistory().length };
          });
          if (ready.layers !== layers || ready.entries !== 6) throw new Error('Reload fixture mismatch: ' + JSON.stringify(ready));
          if (i) sample('reload/' + size + '/' + layers, ready);
        }
      }
    } else if (group === 'encoding') {
      for (const content of ['flat', 'noise']) {
        await fixture(2048, 2048);
        if (content === 'noise') {
          await tab.evaluate(() => {
            const app = document.querySelector('drawing-app');
            const ctx = app._state.layers[0].canvas.getContext('2d');
            const data = ctx.createImageData(2048, 2048);
            let seed = 17;
            for (let i = 0; i < data.data.length; i += 4) {
              seed ^= seed << 13;
              seed ^= seed >>> 17;
              seed ^= seed << 5;
              data.data[i] = seed & 255;
              data.data[i + 1] = (seed >>> 8) & 255;
              data.data[i + 2] = (seed >>> 16) & 255;
              data.data[i + 3] = 255;
            }
            ctx.putImageData(data, 0, 0);
            app.canvas.composite();
          });
        }
        await action('save');
        for (let i = 0; i < 6; i++) {
          await action('color', colors[i % 2]);
          if (!(await press()).patch) throw new Error('Missing stroke');
          const saved = await action('save');
          const exported = await action('export');
          if (i) {
            sample(content + '/save', saved);
            sample(content + '/export', exported);
          }
        }
      }
      for (let i = 0; i < 6; i++) {
        await fixture(2048, 2048, 8);
        await action('save');
        await action('merge');
        const saved = await action('save');
        if (i) sample('merge/save', saved);
      }
    } else if (group === 'view1' || group === 'view2') {
      for (const layers of [1, 8]) {
        await fixture(2048, 2048, layers);
        const result = await tab.evaluate(async () => {
          const app = document.querySelector('drawing-app');
          const c = app.canvas;
          const elements = ['app-toolbar', 'tool-settings', 'layers-panel']
            .map(tag => app.shadowRoot.querySelector(tag)).filter(Boolean);
          const counts = {};
          const originals = elements.map(el => el.performUpdate);
          const originalComposite = c._composite;
          const composite = [];
          const times = [];
          let measuring = false;
          elements.forEach((el, index) => {
            counts[el.localName] = 0;
            el.performUpdate = function (...args) {
              if (measuring) counts[el.localName]++;
              return originals[index].apply(this, args);
            };
          });
          c._composite = function (...args) {
            const start = performance.now();
            const result = originalComposite.apply(this, args);
            if (measuring) composite.push(performance.now() - start);
            return result;
          };
          for (let i = 0; i < 120; i++) {
            const t = await new Promise(requestAnimationFrame);
            measuring = i >= 20;
            if (measuring) times.push(t);
            c.mainCanvas.dispatchEvent(new WheelEvent('wheel', {
              deltaY: i % 20 < 10 ? 2 : -2, bubbles: true, composed: true, cancelable: true,
            }));
          }
          const end = await new Promise(requestAnimationFrame);
          times.push(end);
          elements.forEach((el, index) => el.performUpdate = originals[index]);
          c._composite = originalComposite;
          return {
            bitmap: [c.mainCanvas.width, c.mainCanvas.height], counts, composite,
            frames: times.slice(1).map((t, i) => Math.round((t - times[i]) * 10) / 10),
          };
        });
        if (!result.composite.length) throw new Error('Pan never composited');
        sample('pan/' + layers, result);
      }
    } else if (group === 'warp') {
      // Exercise the supported fallback even on a GPU workstation.
      await tab.evaluate(() => {
        const get = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
          return kind === 'webgl2' ? null : get.call(this, kind, ...args);
        };
      });
      for (const size of [512, 1024, 2048]) {
        for (let i = 0; i < 6; i++) {
          await fixture(size, size);
          const result = await tab.evaluate(async size => {
            const c = document.querySelector('drawing-app').canvas;
            c.selectAllCanvas();
            const tm = c._transformManager;
            const modifiers = { ctrl: true, alt: false, shift: false };
            tm.onPointerDown({ x: 0, y: 0 }, modifiers);
            if (tm._interaction.type !== 'perspective') throw new Error('Corner missed');
            const point = { x: size / 8, y: size / 12 };
            const start = performance.now();
            tm.onPointerMove(point, modifiers);
            c._composite(false);
            const draft = performance.now();
            c._composite(false);
            const cached = performance.now();
            tm.onPointerUp(point);
            c.composite();
            const resting = performance.now();
            if (tm._refinement) {
              await new Promise(resolve => c.previewCanvas.addEventListener('warp-ready', resolve, { once: true }));
            }
            return { draft: draft - start, cached: cached - draft, resting: resting - cached,
              refined: performance.now() - resting };
          }, size);
          if (i) sample('cpu/' + size, result);
        }
      }
    } else if (group === 'strokes') {
      await tab.evaluate(() => {
        const c = document.querySelector('drawing-app').canvas;
        for (const key of ['_composite', '_captureBeforeDraw', '_commitStroke', '_readChangedPatch']) {
          const original = c[key];
          c[key] = function (...args) {
            const start = performance.now();
            try { return original.apply(this, args); }
            finally { window.strokeTrace?.[key].push(performance.now() - start); }
          };
        }
      });
      for (const [size, layers, shape] of [[2048, 1, 'level'], [2048, 1, 'diagonal'], [2048, 8, 'diagonal'], [4096, 1, 'level'], [4096, 1, 'diagonal'], [4096, 1, 'dot']]) {
        await fixture(size, size, layers);
        const [mx, my] = await center();
        const zoom = await tab.evaluate(() => document.querySelector('drawing-app').canvas.getZoom());
        const length = size * zoom * 0.6;
        const dx = shape === 'dot' ? 0 : shape === 'level' ? length : length / Math.sqrt(2);
        const dy = shape === 'diagonal' ? dx : 0;
        for (let i = 0; i < 6; i++) {
          await action('color', colors[i % 2]);
          await nextFrame();
          await tab.mouse.move(mx - dx / 2, my - dy / 2);
          await tab.evaluate(() => {
            const trace = window.strokeTrace = { times: [], _composite: [], _captureBeforeDraw: [], _commitStroke: [], _readChangedPatch: [] };
            const frame = t => { trace.times.push(t); trace.raf = requestAnimationFrame(frame); };
            trace.raf = requestAnimationFrame(frame);
          });
          await tab.mouse.down();
          if (dx) await tab.mouse.move(mx + dx / 2, my + dy / 2, { steps: 32 });
          await tab.mouse.up();
          const result = await tab.evaluate(() => {
            const t = window.strokeTrace;
            cancelAnimationFrame(t.raf);
            window.strokeTrace = null;
            const c = document.querySelector('drawing-app').canvas;
            const entry = c.getHistory()[c.getHistoryIndex()];
            if (entry?.type !== 'patch') throw new Error('Stroke did not record history');
            return {
              down: window.benchEvents.pointerdown.sync, up: window.benchEvents.pointerup.sync,
              capture: t._captureBeforeDraw[0], commit: t._commitStroke[0], diff: t._readChangedPatch.reduce((sum, ms) => sum + ms, 0),
              patch: [entry.before.width, entry.before.height], historyBytes: [entry, ...(entry.parts ?? [])].reduce((n, p) => n + p.before.data.byteLength + p.after.data.byteLength, 0),
              frames: t.times.slice(1).map((time, j) => Math.round((time - t.times[j]) * 10) / 10),
              composite: t._composite,
            };
          });
          if (i) sample(shape + '/' + size + '/' + layers, result);
        }
      }
    } else if (group === 'warp-check') {
      await fixture(768, 768);
      const result = await tab.evaluate(async () => {
        const get = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type, ...args) {
          return type === 'webgl2' ? null : get.call(this, type, ...args);
        };
        const a = document.querySelector('drawing-app'), c = a.canvas;
        const layer = a._state.layers[0].canvas.getContext('2d');
        layer.clearRect(0, 0, 768, 768);
        layer.fillStyle = '#617fdd';
        layer.fillRect(0, 0, 768, 180);
        layer.fillStyle = 'rgba(187, 30, 92, .47)';
        layer.fillRect(110, 55, 620, 640);
        c.selectAllCanvas();
        const tm = c._transformManager;
        const mods = { ctrl: true, alt: false, shift: false };
        tm.onPointerDown({ x: 0, y: 0 }, mods);
        tm.onPointerMove({ x: 57, y: 38 }, mods);
        tm.onPointerUp({ x: 57, y: 38 });
        c.composite();
        const old = tm._refinement;
        if (!old) throw new Error('No pending CPU preview');
        tm.x += 15;
        if (old.canvas.width !== 0) throw new Error('Old preview survived corner change');
        c.composite();
        await new Promise(r => c.previewCanvas.addEventListener('warp-ready', r, { once: true }));
        const refined = tm._warpCache;
        if (!refined || refined.scale !== 1) throw new Error('Missing full preview');
        const expected = document.createElement('canvas');
        expected.width = expected.height = 768;
        const ctx = expected.getContext('2d');
        ctx.drawImage(refined.canvas, refined.x, refined.y);
        tm._warpCache = null;
        const committed = document.createElement('canvas');
        committed.width = committed.height = 768;
        tm.commit(committed);
        const before = ctx.getImageData(0, 0, 768, 768).data;
        const after = committed.getContext('2d').getImageData(0, 0, 768, 768).data;
        if (!before.some(n => n !== 0) || !before.every((n, i) => n === after[i])) throw new Error('CPU refinement differs from commit');
        return { passed: true };
      });
      sample('cpu/refined-pixels-and-cancel', result);
    } else if (group === 'verify' || group === 'verify2') {
      const snapshot = () => tab.evaluate(async () => {
        const a = document.querySelector('drawing-app');
        const layers = await Promise.all(a._state.layers.map(async l => {
          const pixels = l.canvas.getContext('2d').getImageData(0, 0, l.canvas.width, l.canvas.height);
          const digest = await crypto.subtle.digest('SHA-256', pixels.data);
          return [l.id, l.name, l.visible, l.opacity, l.blendMode, [...new Uint8Array(digest)]];
        }));
        return JSON.stringify([a._state.activeLayerId, layers]);
      });
      const check = (actual, expected, label) => {
        if (actual !== expected) throw new Error('Mismatch: ' + label);
      };
      const redo = () => tab.evaluate(() => document.querySelector('drawing-app').canvas.redo());
      const reload = async () => { await tab.reload(); await tab.evaluate(() => window.benchReady); };
      // Older history can contain a patch that Canvas clips at replay time.
      for (const x of [-2, -1, 63, 64]) {
        await fixture(64, 64);
        const projectId = await tab.evaluate(x => {
          const a = document.querySelector('drawing-app');
          const before = new ImageData(2, 1), after = new ImageData(2, 1);
          before.data.set([0, 0, 0, 255, 0, 0, 0, 255]);
          after.data.fill(255);
          a.canvas.setHistory([{ type: 'patch', layerId: a._state.activeLayerId, x, y: 0, before, after }], 0);
          return a._currentProject.id;
        }, x);
        await action('save');
        await reload();
        check(await tab.evaluate(() => document.querySelector('drawing-app').canvas.getHistoryIndex()), 0,
          'retained clipped undo entry');
        const original = await snapshot();
        await action('undo');
        const undone = await snapshot();
        check(undone !== original, x === -1 || x === 63, 'undo clips at the layer edge');
        await action('save');
        await reload();
        check(await tab.evaluate(() => document.querySelector('drawing-app')._currentProject.id), projectId,
          'reopened original project after clipped undo');
        check(await snapshot(), undone, 'clipped undo persisted pixels');
        await redo();
        check(await snapshot(), original, 'clipped redo pixels');
      }
      sample('history/clipped-undo-save-reload', { passed: true });
      for (const mode of ['down', 'visible']) {
        await fixture(256, 256, 4);
        await tab.evaluate(() => {
          const a = document.querySelector('drawing-app');
          const layers = a._state.layers;
          const c = a.canvas;
          layers[0].canvas.getContext('2d').clearRect(0, 0, 200, 200);
          c.ctx.setLayerVisibility(layers[1].id, false);
          c.ctx.setLayerOpacity(layers[2].id, 0.65);
          c.ctx.setLayerBlendMode(layers[3].id, 'multiply');
          c.setHistory([], -1);
        });
        await nextFrame();
        await action('save');
        const before = await snapshot();
        await tab.evaluate(mode => {
          const a = document.querySelector('drawing-app');
          window.untouchedLayer = a._state.layers[1].canvas;
          if (mode === 'down') a.canvas.ctx.mergeLayerDown(a._state.activeLayerId);
          else a.canvas.ctx.mergeVisibleLayers();
        }, mode);
        const merged = await snapshot();
        if (before === merged) throw new Error('Merge left fixture unchanged');
        await action('undo');
        check(await snapshot(), before, mode + ' undo');
        check(await tab.evaluate(() => document.querySelector('drawing-app')._state.layers[1].canvas === window.untouchedLayer),
          true, 'untouched layer identity');
        await redo();
        check(await snapshot(), merged, mode + ' redo');
        await action('save');
        await reload();
        check(await snapshot(), merged, mode + ' reload');
        await action('undo');
        check(await snapshot(), before, mode + ' persisted undo');
        sample('merge/' + mode, { passed: true });
      }
      await fixture(1024, 1024);
      await action('save');
      const blank = await snapshot();
      const [cx, cy] = await center();
      const zoom = await tab.evaluate(() => document.querySelector('drawing-app').canvas.getZoom());
      await tab.mouse.move(cx - zoom * 380, cy - zoom * 380);
      await tab.mouse.down();
      await tab.mouse.move(cx + zoom * 380, cy + zoom * 380, { steps: 24 });
      await tab.mouse.up();
      const drawn = await snapshot();
      if (drawn === blank) throw new Error('Empty sparse stroke');
      const sparse = await tab.evaluate(() => document.querySelector('drawing-app').canvas.getHistory().at(-1).parts?.length);
      if (!sparse) throw new Error('Sparse path missed');
      await action('save');
      await reload();
      check(await snapshot(), drawn, 'sparse persisted pixels');
      await action('undo');
      check(await snapshot(), blank, 'sparse undo');
      await action('save');
      await reload();
      check(await snapshot(), blank, 'persisted undo');
      await redo();
      check(await snapshot(), drawn, 'persisted sparse redo');
      sample('sparse/save-undo-redo', { parts: sparse + 1, passed: true });
      await fixture(512, 512);
      await action('tool', 'text');
      await tab.evaluate(() => {
        const api = document.querySelector('drawing-app').canvas.ctx;
        api.setFontFamily('serif');
        api.setFontItalic(true);
        api.setFontSize(43);
      });
      const clean = await snapshot();
      await press();
      await tab.keyboard.insertText('ƒjÁ');
      await tab.keyboard.press('Shift+Enter');
      await tab.keyboard.insertText('gÅy');
      await action('commitText');
      const ink = await snapshot();
      if (ink === clean) throw new Error('Text produced no ink');
      await action('undo');
      check(await snapshot(), clean, 'multiline italic glyph overhang');
      await redo();
      check(await snapshot(), ink, 'text redo');
      sample('text/overhang', { passed: true });
      await fixture(1024, 1024, 3);
      const comparePan = await tab.evaluate(() => {
        const a = document.querySelector('drawing-app'), c = a.canvas;
        const layers = a._state.layers;
        layers[0].canvas.getContext('2d').clearRect(50, 30, 900, 900);
        c.ctx.setLayerBlendMode(layers[2].id, 'multiply');
        c.ctx.setLayerOpacity(layers[1].id, 0.61);
        const ctx = c.mainCanvas.getContext('2d');
        const get = () => ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data;
        const results = [];
        for (const [zoom, x, y] of [[1, 6, 9], [0.375, 7, -11], [0.475, 52, 8], [0.733, 51, -10], [0.733, 51.25, -10.625], [1.15, -123.75, 30.25]]) {
          c.setViewport(zoom, x, y);
          c._composite(true);
          const expected = get();
          c._composite(false);
          c._composite(false);
          if (1024 * zoom * devicePixelRatio <= Math.min(ctx.canvas.width, ctx.canvas.height) && !c._baseCacheKey)
            throw new Error('Cache bypassed');
          const actual = get();
          if (c._baseCacheKey && x > 0 && y > 0) {
            c.setViewport(zoom, x + 3, y + 2);
            c._composite(false);
            const translated = get();
            c._composite(true);
            const direct = get();
            if (translated.some((v, i) => v !== direct[i])) throw new Error('Translated cache differs at zoom ' + zoom);
          }
          let changed = 0, maxDifference = 0;
          for (let i = 0; i < actual.length; i++) {
            if (actual[i] !== expected[i]) changed++;
            maxDifference = Math.max(maxDifference, Math.abs(actual[i] - expected[i]));
          }
          results.push({ zoom, changed, maxDifference });
        }
        return results;
      });
      if (comparePan.some(r => r.changed)) throw new Error('Pan pixel mismatch ' + JSON.stringify(comparePan));
      sample('pan/pixels', { passed: true });
      for (const operation of ['save', 'transform', 'shortcut']) {
        await fixture(1536, 1536);
        await action('tool', 'fill');
        await action('color', '#1155aa');
        const pendingFill = await tab.evaluate(async operation => {
          const a = document.querySelector('drawing-app'), c = a.canvas;
          const ctx = a._state.layers[0].canvas.getContext('2d');
          ctx.fillStyle = '#000';
          ctx.fillRect(1000, 0, 2, 1536);
          ctx.fillRect(400, 400, 32, 32);
          const r = c.mainCanvas.getBoundingClientRect(), v = c.getViewport();
          const args = { pointerId: 1, button: 0, clientX: r.x + v.panX + 700 * v.zoom,
            clientY: r.y + v.panY + 700 * v.zoom, bubbles: true, composed: true };
          c.mainCanvas.dispatchEvent(new PointerEvent('pointerdown', args));
          const pending = c.fillPending;
          c.mainCanvas.dispatchEvent(new PointerEvent('pointerup', args));
          if (operation !== 'save') {
            if (operation === 'shortcut') {
              a.dispatchEvent(new KeyboardEvent('keydown', { key: 't', ctrlKey: true, bubbles: true, cancelable: true }));
            } else {
              c.enterTransformMode();
            }
            if (!c.isTransformActive() || c.fillPending) throw new Error('Transform lifted unfinished fill');
            c.cancelTransform();
          }
          await a._save(true);
          const pixels = ctx.getImageData(0, 0, 1536, 1536).data;
          for (let i = 0; i < pixels.length; i += 4) {
            const x = (i / 4) % 1536, y = Math.floor(i / 4 / 1536);
            const wall = x === 1000 || x === 1001 || (x >= 400 && x < 432 && y >= 400 && y < 432);
            const expected = wall ? 0 : x < 1000 ? 0x1155aa : 0xffffff;
            if (((pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2]) !== expected || pixels[i + 3] !== 255)
              throw new Error('Fill changed wrong pixel at ' + [x, y]);
          }
          return pending;
        }, operation);
        check(pendingFill, true, operation + ' overlaps fill');
        const filled = await snapshot();
        await reload();
        check(await snapshot(), filled, operation + ' during fill preserves pixels on reload');
        sample('fill/' + operation + '-while-pending', { passed: true });
      }
    } else if (group === 'pool') {
      for (const [w, h] of [[4096, 256], [256, 4096], [256, 256]]) {
        await fixture(w, h);
        await press();
        const dimensions = await tab.evaluate(() => {
          const buf = document.querySelector('drawing-app').canvas._engine._bufferPool.current;
          return [buf.width, buf.height];
        });
        sample('pool/' + w + 'x' + h, { dimensions });
      }
    } else {
      throw new Error('Unknown group ' + group);
    }
    if (errors.length) throw new Error(errors.join('\n'));
    return { group, initialReady, rows };
  } finally {
    await context.close();
  }
}
