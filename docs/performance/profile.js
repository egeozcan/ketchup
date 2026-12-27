// Run with playwright-cli run-code --filename (see the accompanying report).
// Each group gets its own disposable browser context and IndexedDB.
async (page) => {
  const [url, request = 'draw'] = page.url().split('#');
  const group = request.replace(/-hint$/, '');
  const hinted = request !== group;
  const context = await page.context().browser().newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: ['view2', 'verify2', 'cache2', 'zoom2'].includes(group) ? 2 : 1, serviceWorkers: 'block',
  });
  try {
    const tab = await context.newPage();
    const errors = [];
    tab.on('pageerror', error => errors.push(error.message));
    if (!['storage', 'encoding', 'verify', 'verify2', 'journal', 'burst', 'noise', 'crop',
      'floats', 'flush', 'switch', 'stored', 'release-save', 'stack-stored', 'files', 'liquify-stored'].includes(group)) {
      await tab.route(url, async route => {
        const response = await route.fetch();
        const html = (await response.text()).replace('<drawing-app ', '<drawing-app embedded ');
        await route.fulfill({ response, body: html });
      });
    }
    await tab.addInitScript(() => {
      // (Builds of before Smudge know only a fill that is.)
      window.paintPending = c => c.paintPending ?? c.fillPending;
      const stats = window.benchCounts = { pixels: 0, reads: 0, readMs: 0, transactions: 0, blobPuts: 0, blobBytes: 0, blobGets: 0 };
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
      const store = IDBObjectStore.prototype, put = store.put, get = store.get;
      store.put = function (...args) {
        if (this.name === 'blobs') {
          stats.blobPuts++;
          stats.blobBytes += args[0].size ?? args[0].byteLength;
        }
        return put.apply(this, args);
      };
      store.get = function (...args) {
        if (this.name === 'blobs') stats.blobGets++;
        return get.apply(this, args);
      };
      window.benchReady = customElements.whenDefined('drawing-app').then(async () => {
        const app = document.querySelector('drawing-app');
        await app.whenReady();
        window.readyCounts = { ...stats };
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
        case 'commitTransform':
          c.commitTransform();
          break;
        case 'crop':
          c.commitCrop();
          break;
        case 'add':
          c.ctx.addLayer();
          break;
        case 'merge':
          // Builds of before the layer commands are measured with this too.
          if (c.ctx.layerCommand) c.ctx.layerCommand('merge');
          else c.ctx.mergeLayerDown(a._state.activeLayerId);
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
      // (What takes long waits for a sign to be painted first. Here it is done at once, as in builds of before that.)
      a._longWork?.runWaiting();
      const sync = performance.now() - start;
      if (pending) value = await pending;
      const wall = performance.now() - start;
      if (name === 'save' && (a._dirty || a._saveFailed)) throw new Error('Save did not finish');
      const stats = window.benchCounts;
      const entry = c.getHistory()[c.getHistoryIndex()];
      return {
        sync, wall, reads: stats.reads - prior.reads, pixels: stats.pixels - prior.pixels,
        releaseToSave: window.releaseAt && performance.now() - window.releaseAt,
        readMs: stats.readMs - prior.readMs,
        tx: stats.transactions - prior.transactions, pngBytes: value?.size,
        ...(name === 'save' ? { puts: stats.blobPuts - prior.blobPuts, bytes: stats.blobBytes - prior.blobBytes } : {}),
        entry: entry?.type, patch: entry?.type === 'patch' ? [entry.before.width, entry.before.height] : undefined,
        historyBytes: entry?.type === 'merge' || entry?.type === 'crop'
          ? [...entry.beforeLayers, ...entry.afterLayers].reduce((n, l) => n + l.imageData.data.byteLength, 0)
          : entry?.type === 'add-layer' ? entry.layer.imageData.data.byteLength : undefined,
      };
    }, [name, args]);
    // Surround Lit's already-installed listener on the actual input canvas. Browser dispatch
    // and paint after the event are outside this interval. Read counters use the same interval.
    await tab.evaluate(group => {
      const c = document.querySelector('drawing-app').canvas;
      window.benchEvents = {};
      let fillStart;
      c.addEventListener('composited', () => {
        if (fillStart !== undefined && !window.paintPending(c)) {
          window.benchEvents.fillWall = performance.now() - fillStart;
          fillStart = undefined;
        }
      });
      for (const type of ['pointerdown', 'pointerup']) {
        let start, prior;
        c.mainCanvas.addEventListener(type, () => {
          prior = { ...window.benchCounts };
          start = performance.now();
          if (type === 'pointerup' && group === 'release-save') window.releaseAt = start;
          if (type === 'pointerdown' && c.ctx.state.activeTool === 'fill') fillStart = start;
        }, true);
        c.mainCanvas.addEventListener(type, () => {
          const stats = window.benchCounts;
          window.benchEvents[type] = {
            sync: performance.now() - start, pixels: stats.pixels - prior.pixels, reads: stats.reads - prior.reads,
          };
        });
      }
    }, group);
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
      await tab.waitForFunction(() => !window.paintPending(document.querySelector('drawing-app').canvas));
      return tab.evaluate(() => {
        const c = document.querySelector('drawing-app').canvas;
        const entry = c.getHistory()[c.getHistoryIndex()];
        return { ...window.benchEvents, index: c.getHistoryIndex(), patch: entry?.type === 'patch' ? [entry.before.width, entry.before.height] : undefined };
      });
    };
    const noise = () => tab.evaluate(() => {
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
    const colors = ['#1155aa', '#ee5533'];
    if (group === 'hints' || hinted) await tab.evaluate(() => {
      window.hint = 'layer+snapshot';
      const app = document.querySelector('drawing-app');
      const create = app._createLayer;
      app._createLayer = function (...args) {
        const layer = create.apply(this, args);
        if (window.hint.includes('layer')) layer.canvas.getContext('2d', { willReadFrequently: true });
        return layer;
      };
      const capture = app.canvas._captureBeforeDraw;
      app.canvas._captureBeforeDraw = function (...args) {
        if (window.hint.includes('snapshot') && !this._beforeDrawBuffer?.width) {
          const buffer = this._beforeDrawBuffer = document.createElement('canvas');
          buffer.width = this.getWidth();
          buffer.height = this.getHeight();
          buffer.getContext('2d', { willReadFrequently: true });
        }
        return capture.apply(this, args);
      };
    });
    if (['dots', 'hints', 'stored'].includes(group)) {
      // Isolate synchronous costs by surface. The optional context hints are
      // a diagnostic experiment confined to this disposable page.
      await tab.evaluate(() => {
        const app = document.querySelector('drawing-app'), c = app.canvas;
        const now = () => performance.now();
        const target = c.mainCanvas;
        let current;
        target.addEventListener('pointerdown', () => {
          current = window.dot = { beforeRead: 0, afterRead: 0, displayCopy: 0 };
        }, true);
        target.addEventListener('pointerup', () => { current = null; });
        for (const key of ['_captureBeforeDraw', '_commitStroke', '_readChangedPatch', '_pushDrawHistory', '_composite']) {
          const fn = c[key];
          c[key] = function (...args) {
            const start = now();
            try { return fn.apply(this, args); }
            finally { if (current) current[key] = now() - start; }
          };
        }
        const proto = CanvasRenderingContext2D.prototype;
        const read = proto.getImageData, draw = proto.drawImage, border = proto.strokeRect;
        proto.getImageData = function (...args) {
          const start = now();
          const result = read.apply(this, args);
          if (current) current[this.canvas === c._beforeDrawCanvas ? 'beforeRead' : 'afterRead'] += now() - start;
          return result;
        };
        proto.drawImage = function (...args) {
          const start = now();
          draw.apply(this, args);
          if (current && this.canvas === target && args[0] === app._state.layers[0].canvas) {
            current.displayCopy += now() - start;
            // Same-colour pixel in the grey margin. Does a deferred cost move
            // to this call if it's the next draw instead of the border?
            if (window.hint === 'probe') {
              const t = now();
              this.save();
              this.resetTransform();
              this.fillStyle = '#3a3a3a';
              this.fillRect(0, 0, 1, 1);
              this.restore();
              current.probe = now() - t;
            }
          }
        };
        proto.strokeRect = function (...args) {
          const start = now();
          border.apply(this, args);
          if (current && this.canvas === target) current.border = now() - start;
        };
      });
      const modes = group === 'hints' ? ['default', 'probe', 'layer', 'layer+snapshot'] : [hinted ? 'layer+snapshot' : 'default'];
      for (const hint of modes) {
        await tab.evaluate(h => { window.hint = h; }, hint);
        for (const size of group === 'dots' ? [1024, 2048, 4096] : [4096]) {
          await fixture(size, size);
          if (group === 'stored') await action('save');
          const [x, y] = await center();
          for (let i = 0; i < 22; i++) {
            await action('color', colors[i % 2]);
            await nextFrame();
            await tab.mouse.click(x, y);
            const result = await tab.evaluate(i => {
              const c = document.querySelector('drawing-app').canvas;
              if (c.getHistoryIndex() !== i) throw new Error('Dot missing from history');
              const e = c.getHistory()[i];
              return { ...window.dot, down: window.benchEvents.pointerdown.sync, up: window.benchEvents.pointerup.sync,
                pixels: window.benchEvents.pointerup.pixels, historyBytes: e.before.data.byteLength * 2 };
            }, i);
            if (i >= 2) sample(hint + '/' + size, result);
          }
        }
      }
    } else if (group === 'draw') {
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
    } else if (group === 'fills') {
      await tab.evaluate(() => {
        const c = document.querySelector('drawing-app').canvas, advance = c._advanceFill;
        c._advanceFill = function (flush) {
          if (!window.paintPending(c)) return advance.call(this, flush);
          const start = performance.now();
          advance.call(this, flush);
          window.slices.push(performance.now() - start);
        };
      });
      for (const mode of ['uniform', 'hole', 'drain']) {
        await fixture(4096, 4096);
        await action('tool', 'fill');
        if (mode !== 'uniform') await tab.evaluate(() => {
          const ctx = document.querySelector('drawing-app')._state.layers[0].canvas.getContext('2d');
          ctx.fillStyle = '#000';
          ctx.fillRect(400, 400, 32, 32);
        });
        const [x, y] = await center();
        await tab.mouse.move(x, y);
        for (let i = 0; i < 6; i++) {
          await action('color', colors[i % 2]);
          await nextFrame();
          await tab.evaluate(([clientX, clientY, mode]) => {
            const c = document.querySelector('drawing-app').canvas;
            window.slices = [];
            window.base = { ...window.benchCounts };
            const args = { clientX, clientY, pointerId: 1, pointerType: 'mouse', bubbles: true, composed: true };
            c.mainCanvas.dispatchEvent(new PointerEvent('pointerdown', { ...args, buttons: 1 }));
            c.mainCanvas.dispatchEvent(new PointerEvent('pointerup', args));
            if (!window.paintPending(c)) throw new Error('Expected asynchronous fill');
            if (mode === 'drain') c.finishPendingFill();
          }, [x, y, mode]);
          await tab.waitForFunction(() => !window.paintPending(document.querySelector('drawing-app').canvas));
          const result = await tab.evaluate(([mode, i]) => {
            const c = document.querySelector('drawing-app').canvas;
            const e = c.getHistory()[c.getHistoryIndex()];
            if (c.getHistoryIndex() !== i || e.after.width !== 4096 || e.after.height !== 4096 ||
                (e.after.data[(400 * 4096 + 400) * 4] === 0) !== (mode !== 'uniform')) throw new Error('Wrong fill');
            return { wall: window.benchEvents.fillWall, down: window.benchEvents.pointerdown.sync,
              slices: window.slices.length, maxSlice: Math.max(...window.slices),
              busy: window.slices.reduce((a, b) => a + b, 0), pixels: window.benchCounts.pixels - window.base.pixels,
              historyBytes: e.before.data.byteLength * 2 };
          }, [mode, i]);
          if (i) sample(mode, result);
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
    } else if (group === 'crop') {
      for (const layers of [1, 8]) {
        for (let i = 0; i < 6; i++) {
          await fixture(2048, 2048, layers);
          await action('save');
          await tab.evaluate(() => {
            document.querySelector('drawing-app').canvas._cropRect = { x: 64, y: 64, w: 1920, h: 1920 };
          });
          const crop = await action('crop');
          if (crop.entry !== 'crop') throw new Error('Missing crop');
          const save = await action('save');
          await tab.reload();
          const ready = await tab.evaluate(async layers => {
            const wall = await window.benchReady;
            const a = document.querySelector('drawing-app');
            if (a._state.documentWidth !== 1920 || a._state.layers.length !== layers ||
                a.canvas.getHistory()[0]?.type !== 'crop') throw new Error('Crop not restored');
            return { wall, gets: window.readyCounts.blobGets };
          }, layers);
          const undo = await action('undo');
          if (await tab.evaluate(() => document.querySelector('drawing-app')._state.documentWidth) !== 2048)
            throw new Error('Undo crop failed');
          if (i) {
            sample('crop/' + layers, crop);
            sample('save/' + layers, save);
            sample('reload/' + layers, ready);
            sample('undo/' + layers, undo);
          }
        }
      }
    } else if (group === 'add') {
      await fixture(4096, 4096);
      for (let i = 0; i < 6; i++) {
        const layer = await action('add');
        if (layer.entry !== 'add-layer') throw new Error('Layer missing');
        if (i) sample('blank/' + (i + 2), layer);
        await nextFrame();
      }
    } else if (['floats', 'flush', 'switch'].includes(group)) {
      await tab.evaluate(() => {
        const app = document.querySelector('drawing-app');
        const dirty = app._markDirty, state = app._backend.state, save = state.save;
        app._markDirty = function (kind = 'work') {
          window.flushTrace?.dirty.push(kind);
          return dirty.call(this, kind);
        };
        state.save = async function (...args) {
          const value = await save.apply(this, args);
          const trace = window.flushTrace;
          if (trace) trace.writes.push(performance.now() - trace.start);
          return value;
        };
      });
      const timedFlush = () => tab.evaluate(async () => {
        const a = document.querySelector('drawing-app');
        const trace = window.flushTrace = { start: performance.now(), dirty: [], writes: [] };
        const pixels = window.benchCounts.pixels;
        const save = a._flushPendingSaveAndWait();
        const sync = performance.now() - trace.start;
        await save;
        const wall = performance.now() - trace.start;
        window.flushTrace = null;
        if (a._dirty || a._saveFailed || !trace.writes.length) throw new Error('Unfinished flush');
        return { sync, wall, pixels: window.benchCounts.pixels - pixels, dirty: trace.dirty, writes: trace.writes,
          lastStateWrite: trace.writes.at(-1), passes: trace.writes.length };
      });
      let destination;
      if (group === 'switch') {
        await fixture(512, 512);
        await action('save');
        destination = await tab.evaluate(() => document.querySelector('drawing-app')._currentProject.id);
      }
      for (const size of group === 'floats' ? [2048, 4096] : [4096]) {
        const modes = group === 'switch' ? ['settled', 'active', 'wake'] : group === 'flush' ? ['pending'] : ['commit', 'pending'];
        for (const mode of modes) {
          for (let i = 0; i < 6; i++) {
            await fixture(size, size);
            await tab.evaluate(() => {
              const app = document.querySelector('drawing-app');
              const ctx = app._state.layers[0].canvas.getContext('2d');
              ctx.fillStyle = '#1155aa';
              ctx.fillRect(128, 128, 64, 64);
              app.canvas.setViewport({ zoom: 0.5, panX: 100, panY: 100 });
            });
            await nextFrame();
            await action('save');
            // Switching tools makes a settings save due, including the float
            // if it is still pending when that save runs.
            await action('tool', 'select');
            await nextFrame();
            const [x, y] = await tab.evaluate(() => {
              const r = document.querySelector('drawing-app').canvas.mainCanvas.getBoundingClientRect();
              return [r.x + 164, r.y + 164];
            });
            await tab.mouse.move(x, y);
            await tab.mouse.down();
            await tab.mouse.move(x + 32, y + 32);
            await tab.mouse.up();
            // The drag took hold of the pixels itself once; now one inside what it selected does.
            if (await tab.evaluate(() => !document.querySelector('drawing-app').canvas.getTransformValues())) {
              await tab.mouse.move(x + 16, y + 16);
              await tab.mouse.down();
              await tab.mouse.move(x + 32, y + 16, { steps: 4 });
              await tab.mouse.up();
            }
            await tab.evaluate(() => {
              const c = document.querySelector('drawing-app').canvas;
              const v = c.getTransformValues();
              if (v?.width !== 64 || v.height !== 64) throw new Error('Missed selection: ' + JSON.stringify(v));
              c.setTransformValue('x', 256);
            });
            if (group === 'switch') {
              await nextFrame();
              await timedFlush();
              if (mode === 'settled') {
                await action('commitTransform');
                await nextFrame();
              }
              const result = await tab.evaluate(async ([id, mode]) => {
                const app = document.querySelector('drawing-app'), end = app._endSwitch;
                let done;
                const complete = new Promise(resolve => { done = resolve; });
                app._endSwitch = function (...args) { end.apply(this, args); done(); };
                const trace = window.flushTrace = { start: performance.now(), dirty: [], writes: [] };
                app.canvas.ctx.switchProject(id);
                const sync = performance.now() - trace.start;
                // Diagnostic control: only shorten the inter-save timer. Use
                // the same wake callback as a second flush during a save.
                let wakes = 0;
                const timer = mode === 'wake' ? setInterval(() => {
                  if (app._wakeSaveSleep) { wakes++; app._wakeSaveSleep(); }
                }, 5) : undefined;
                await complete;
                const wall = performance.now() - trace.start;
                clearInterval(timer);
                app._endSwitch = end;
                window.flushTrace = null;
                if (app._currentProject.id !== id || app._state.documentWidth !== 512 || !trace.writes.length)
                  throw new Error('Project switch failed');
                return { sync, wall, wakes, dirty: trace.dirty, writes: trace.writes,
                  lastStateWrite: trace.writes.at(-1), passes: trace.writes.length };
              }, [destination, mode]);
              if (i) sample(mode, result);
              continue;
            }
            if (group === 'floats') await nextFrame();
            const first = mode === 'pending' ? await timedFlush() : null;
            const commit = await action('commitTransform');
            if (commit.patch?.join() !== '192,64') throw new Error('Unexpected patch ' + commit.patch);
            if (group === 'floats') await nextFrame();
            const after = await timedFlush();
            if (i) {
              if (first) sample(mode + '/save/' + size, first);
              sample(mode + '/commit/' + size, commit);
              sample(mode + '/after/' + size, after);
            }
          }
        }
      }
    } else if (group === 'release-save') {
      // Include work deferred from the pointer handler and the trip through
      // Playwright between mouse.up and the explicit flush. No idle frames.
      for (const shape of ['dot', 'horizontal', 'diagonal']) {
        await fixture(4096, 4096);
        await action('save');
        const [mx, my] = await center();
        const z = await tab.evaluate(() => document.querySelector('drawing-app').canvas.getZoom());
        const dx = shape === 'dot' ? 0 : 4096 * z * 0.3 / (shape === 'diagonal' ? Math.SQRT2 : 1);
        const dy = shape === 'diagonal' ? dx : 0;
        for (let i = 0; i < 12; i++) {
          const y = my + (i - 6) * 32 * z;
          await tab.mouse.move(mx - dx, y - dy);
          await tab.mouse.down();
          if (dx) await tab.mouse.move(mx + dx, y + dy, { steps: 3 });
          await tab.mouse.up();
          const result = await action('save');
          if (!result.releaseToSave || !result.puts || !result.patch) throw new Error('Missing edit');
          if (i >= 2) sample(shape, result);
        }
      }
    } else if (['journal', 'burst', 'noise'].includes(group)) {
      // Reopen the same project repeatedly. The digest check is outside the
      // ready interval and the counters are frozen at whenReady().
      const snapshot = () => tab.evaluate(async () => {
        const a = document.querySelector('drawing-app'), layer = a._state.layers[0];
        const ctx = layer.canvas.getContext('2d');
        const hash = await crypto.subtle.digest('SHA-256', ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data);
        const history = a.canvas.getHistory();
        const parts = history.flatMap(p => [p, ...(p.parts ?? [])]);
        const historyBytes = parts.reduce((n, p) => n + p.before.data.byteLength + p.after.data.byteLength, 0);
        const bytes = new Uint8Array(historyBytes);
        let offset = 0;
        for (const p of parts) {
          for (const image of [p.before, p.after]) {
            bytes.set(image.data, offset);
            offset += image.data.byteLength;
          }
        }
        const undoHash = await crypto.subtle.digest('SHA-256', bytes);
        const digest = [hash, undoHash].map(h => [...new Uint8Array(h)].join(','));
        const geometry = history.map(entry => [entry, ...(entry.parts ?? [])]
          .map(p => [p.x, p.y, p.before.width, p.before.height]));
        return { digest: [digest, geometry], entries: history.length, parts: parts.length, historyBytes };
      });
      const reload = async (label, count) => {
        const expected = await snapshot();
        if (expected.entries !== count) throw new Error('Unexpected history count');
        for (let j = 0; j < 6; j++) {
          await tab.reload();
          const result = await tab.evaluate(async () => {
            const wall = await window.benchReady;
            const { transactions, blobGets } = window.readyCounts;
            return { wall, tx: transactions, gets: blobGets };
          });
          const { digest, ...sizes } = await snapshot();
          if (JSON.stringify({ digest, ...sizes }) !== JSON.stringify(expected)) throw new Error('Reload mismatch');
          if (j) sample(label + '/reload/' + count, { ...result, ...sizes });
        }
      };
      const save = async (label, expected) => {
        const data = await action('save');
        const info = await tab.evaluate(() => {
          const app = document.querySelector('drawing-app'), c = app.canvas;
          const blob = app._savedLayerBlobs.get(app._state.activeLayerId);
          const history = c.getHistory();
          return { overlays: blob.patches?.length ?? 0, entries: history.length, parts: (history.at(-1).parts?.length ?? 0) + 1 };
        });
        if (info.entries !== expected || !data.reads || !data.puts) throw new Error('Edit did not flush');
        sample(label + (info.overlays ? '/delta' : '/checkpoint'), { ...data, ...info });
      };
      if (group === 'journal') {
        for (const shape of ['horizontal', 'diagonal']) {
          await fixture(4096, 4096);
          await action('save');
          for (let i = 1; i <= 20; i++) {
            const [mx, my] = await center();
            const z = await tab.evaluate(() => document.querySelector('drawing-app').canvas.getZoom());
            const dx = 4096 * z * 0.3 / (shape === 'diagonal' ? Math.SQRT2 : 1);
            const dy = shape === 'diagonal' ? dx : 0;
            const y = my + (i - 10) * 32 * z;
            await tab.mouse.move(mx - dx, y - dy);
            await tab.mouse.down();
            await tab.mouse.move(mx + dx, y + dy, { steps: 3 });
            await tab.mouse.up();
            await save(shape, i);
            if ([1, 10, 20].includes(i)) await reload(shape, i);
          }
        }
      } else {
        for (const n of [32, 33]) {
          for (let i = 0; i < 5; i++) {
            await fixture(2048, 2048);
            if (group === 'noise') await noise();
            await action('save');
            const [x, y] = await center();
            for (let j = 0; j < n; j++) await tab.mouse.click(x - 160 + j * 10, y);
            await save('dots/' + n, n);
          }
          await reload('dots', n);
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
        if (content === 'noise') await noise();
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
    } else if (group === 'cache' || group === 'cache2') {
      // Check both actual reuse and a fresh rasterization at each position.
      // Integer pans must preserve the scale and fractional phase.
      await fixture(1024, 1024, 3);
      const results = await tab.evaluate(async () => {
        const app = document.querySelector('drawing-app'), c = app.canvas;
        const layers = app._state.layers;
        layers[0].canvas.getContext('2d').clearRect(50, 30, 900, 900);
        // (Layers in Normal alone, or they would be drawn from the picture of their stack.)
        c.ctx.setLayerOpacity(layers[1].id, 0.61);
        await app.updateComplete;
        const hash = async () => {
          const bytes = await (await app.exportImage({ type: 'image/png' })).arrayBuffer();
          return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].join(',');
        };
        const before = await hash();
        const ctx = c.mainCanvas.getContext('2d');
        const get = () => ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data;
        const difference = (a, b) => {
          let pixels = 0, max = 0, overOne = 0;
          for (let i = 0; i < a.length; i += 4) {
            let d = 0;
            for (let j = i; j < i + 4; j++) d = Math.max(d, Math.abs(a[j] - b[j]));
            if (d) pixels++;
            if (d > 1) overOne++;
            max = Math.max(max, d);
          }
          return { pixels, max, overOne };
        };
        const results = [];
        let renders = 0;
        const checker = c._drawCheckerboard;
        c._drawCheckerboard = function (...args) {
          renders++;
          return checker.apply(this, args);
        };
        for (const zoom of [0.375, 0.475, 0.5, 0.6, 0.325, 0.333, 0.49, 0.51, 0.52, 0.599]) {
          c.setViewport({ zoom, panX: 52, panY: 8 });
          c._composite(true);
          const baseline = get();
          c._composite(false);
          c._composite(false);
          if (!c._baseCacheKey) throw new Error('Bypassed cache');
          const same = difference(baseline, get());
          const beforePan = renders;
          c.setViewport({ zoom, panX: 55, panY: 10 });
          c._composite(false);
          const shifted = get();
          if (renders !== beforePan) throw new Error('Integer pan repainted the base');
          c._composite(true);
          const direct = get();
          if (renders === beforePan) throw new Error('Fresh composite reused stale pixels');
          c._composite(true);
          results.push({ zoom, same, translated: difference(shifted, direct), repeat: difference(get(), direct) });
        }
        c._drawCheckerboard = checker;
        if (before !== await hash()) throw new Error('PNG changed on pan');
        return results;
      });
      for (const result of results) {
        if (result.same.pixels || result.translated.pixels || result.repeat.pixels)
          throw new Error('Pixel mismatch ' + JSON.stringify(result));
        sample('pan/' + result.zoom, { ...result, pngEqual: true });
      }
    } else if (['view1', 'view2', 'zoom2'].includes(group)) {
      const cases = group === 'zoom2' ? [[8, 'fractional'], [8, 'actual'], [8, 'zoom']] : [[1, 'pan'], [8, 'pan']];
      for (const [layers, mode] of cases) {
        await fixture(2048, 2048, layers);
        const result = await tab.evaluate(async mode => {
          const app = document.querySelector('drawing-app');
          const c = app.canvas;
          if (mode === 'actual') c.setViewport({ zoom: 1, panX: -500, panY: -700 });
          const rect = c.mainCanvas.getBoundingClientRect();
          let cached = 0;
          const draw = c._drawCachedBase;
          c._drawCachedBase = function (...args) {
            const previousKey = this._baseCacheKey;
            const hit = draw.apply(this, args);
            if (hit && measuring && previousKey === this._baseCacheKey) cached++;
            return hit;
          };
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
              clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height / 2, ctrlKey: mode === 'zoom',
              deltaY: (i % 20 < 10 ? 1 : -1) * (mode === 'fractional' ? 1.25 : 2),
              bubbles: true, composed: true, cancelable: true,
            }));
          }
          const end = await new Promise(requestAnimationFrame);
          times.push(end);
          elements.forEach((el, index) => el.performUpdate = originals[index]);
          c._composite = originalComposite;
          c._drawCachedBase = draw;
          return {
            cached, zoom: c.getZoom(),
            bitmap: [c.mainCanvas.width, c.mainCanvas.height], counts, composite,
            frames: times.slice(1).map((t, i) => Math.round((t - times[i]) * 10) / 10),
          };
        }, mode);
        if (!result.composite.length) throw new Error('Pan never composited');
        sample(mode + '/' + layers, result);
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
            c.selectAll();
            c.enterTransformMode();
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
            if (tm._warp._refinement) {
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
        for (const key of ['_composite', '_captureBeforeDraw', '_commitStroke', '_readChangedPatch', '_pushDrawHistory']) {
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
            const trace = window.strokeTrace = { times: [], _composite: [], _captureBeforeDraw: [], _commitStroke: [], _readChangedPatch: [], _pushDrawHistory: [] };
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
              capture: t._captureBeforeDraw[0], commit: t._commitStroke[0], history: t._pushDrawHistory[0],
              diff: t._readChangedPatch.length ? t._readChangedPatch.reduce((sum, ms) => sum + ms, 0) : null,
              patch: [entry.before.width, entry.before.height], historyBytes: [entry, ...(entry.parts ?? [])].reduce((n, p) => n + p.before.data.byteLength + p.after.data.byteLength, 0),
              frames: t.times.slice(1).map((time, j) => Math.round((time - t.times[j]) * 10) / 10),
              composite: t._composite,
            };
          });
          if (i === 5) result.finalPixels = await tab.evaluate(async () => {
            const app = document.querySelector('drawing-app');
            const canvas = app._state.layers.find(l => l.id === app._state.activeLayerId).canvas;
            const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
            const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', pixels.data));
            return Array.from(digest, n => n.toString(16).padStart(2, '0')).join('');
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
        c.selectAll();
        c.enterTransformMode();
        const tm = c._transformManager;
        const mods = { ctrl: true, alt: false, shift: false };
        tm.onPointerDown({ x: 0, y: 0 }, mods);
        tm.onPointerMove({ x: 57, y: 38 }, mods);
        tm.onPointerUp({ x: 57, y: 38 });
        c.composite();
        const old = tm._warp._refinement;
        if (!old) throw new Error('No pending CPU preview');
        tm.x += 15;
        c.composite();
        if (old.canvas.width !== 0) throw new Error('Old preview survived corner change');
        await new Promise(r => c.previewCanvas.addEventListener('warp-ready', r, { once: true }));
        const refined = tm._warp._full;
        if (!refined || refined.scale !== 1) throw new Error('Missing full preview');
        const expected = document.createElement('canvas');
        expected.width = expected.height = 768;
        const ctx = expected.getContext('2d');
        ctx.drawImage(refined.canvas, refined.x, refined.y);
        tm._warp._full = null;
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
          return [l.id, l.name, l.visible, l.opacity, l.blendMode, !!l.alphaLocked, [...new Uint8Array(digest)]];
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
          const { ctx } = a.canvas;
          if (ctx.layerCommand) ctx.layerCommand(mode === 'down' ? 'merge' : 'merge-visible');
          else if (mode === 'down') ctx.mergeLayerDown(a._state.activeLayerId);
          else ctx.mergeVisibleLayers();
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
      await fixture(128, 128);
      await tab.evaluate(() => {
        const a = document.querySelector('drawing-app'), c = a.canvas;
        const layer = a._state.layers[0], ctx = layer.canvas.getContext('2d');
        ctx.clearRect(0, 0, 128, 128);
        const faint = new ImageData(1, 1);
        faint.data[3] = 1;
        ctx.putImageData(faint, 10, 10);
        c.ctx.setLayerAlphaLocked(layer.id, true);
        c.setHistory([], -1);
      });
      await action('tool', 'fill');
      await action('color', '#ff0000');
      await action('save');
      const faint = await snapshot();
      const tinted = await press();
      check(String(tinted.patch), '1,1', 'locked fill changes only the faint pixel');
      const red = await snapshot();
      if (red === faint) throw new Error('Locked fill missed the faint pixel');
      await action('save');
      await reload();
      check(await snapshot(), red, 'locked overlay on reload');
      await action('undo');
      check(await snapshot(), faint, 'locked fill undo');
      await action('color', '#010101');
      await press();
      check(await snapshot(), faint, 'locked fill rounds to the same colour');
      await redo();
      check(await snapshot(), red, 'invisible locked fill preserved redo');
      sample('fill/locked-undo-redo', { passed: true });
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
          c.setViewport({ zoom, panX: x, panY: y });
          c._composite(true);
          const expected = get();
          c._composite(false);
          c._composite(false);
          if (1024 * zoom * devicePixelRatio <= Math.min(ctx.canvas.width, ctx.canvas.height) && !c._baseCacheKey)
            throw new Error('Cache bypassed');
          const actual = get();
          if (c._baseCacheKey && x > 0 && y > 0) {
            c.setViewport({ zoom, panX: x + 3, panY: y + 2 });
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
          const pending = window.paintPending(c);
          c.mainCanvas.dispatchEvent(new PointerEvent('pointerup', args));
          if (operation !== 'save') {
            if (operation === 'shortcut') {
              a.dispatchEvent(new KeyboardEvent('keydown', { key: 't', ctrlKey: true, bubbles: true, cancelable: true }));
            } else {
              c.enterTransformMode();
            }
            if (!c.isTransformActive() || window.paintPending(c)) throw new Error('Transform lifted unfinished fill');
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
    } else if (group === 'selection') {
      // Six layers of 4096 x 4096, and a wavy outline round about 40% of them.
      await fixture(4096, 4096, 6);
      await tab.evaluate(() => {
        const a = document.querySelector('drawing-app'), c = a.canvas, tool = c._selectionTool, { jobs } = tool;
        const ctx = c._activeLayer().canvas.getContext('2d');
        for (let i = 0; i < 400; i++) {
          ctx.fillStyle = 'hsla(' + i * 7 % 360 + ' 80% 50% / .8)';
          ctx.beginPath();
          ctx.arc(i * 733 % 4096, i * 391 % 4096, 20 + i % 150, 0, 7);
          ctx.fill();
        }
        const none = { shift: false, alt: false, ctrl: false };
        const options = async (change, mode = 'new') => {
          c.ctx.setTool('select');
          c.ctx.setSelectOptions(change);
          c.ctx.setSelectMode(mode);
          await a.updateComplete;
          await c.updateComplete;
        };
        const at = (x, y) => {
          const v = c.getViewport();
          return { x: v.panX + x * v.zoom, y: v.panY + y * v.zoom };
        };
        const clock = run => {
          const start = performance.now();
          run();
          // (As in `action`, what waits is done at once.)
          c.longWork?.runWaiting();
          return performance.now() - start;
        };
        const advance = jobs._advance;
        jobs._advance = function () { window.slices.push(clock(() => advance.call(this))); };
        window.slices = [];
        const lib = window.selectionBench = {
          clock, options,
          /** Draws a lasso with the tool: what letting go of it costs. */
          async lasso(x, y, r, mode) {
            await options({ shape: 'lasso', smooth: true }, mode);
            const points = Array.from({ length: 1500 }, (_, i) => {
              const t = i / 750 * Math.PI, d = r * (1 + 0.06 * Math.sin(9 * t) + 0.03 * Math.sin(41 * t));
              return at(x + d * Math.cos(t), y + d * Math.sin(t));
            });
            tool.pointerDown(points[0], 'mouse', none, performance.now());
            for (const p of points.slice(1)) tool.pointerMove(p, none);
            return clock(() => tool.pointerUp());
          },
          /** Selects without the time of drawing it. */
          async big() {
            c.deselect();
            await lib.lasso(2048, 2048, 1480, 'new');
            await options({ shape: 'rectangle' });
          },
          /** Runs a command or press that may take slices, to its end. */
          async job(start) {
            window.slices.length = 0;
            const began = performance.now(), down = clock(start);
            await jobs.settled();
            const { slices } = window;
            return { wall: performance.now() - began, down, slices: slices.length, maxSlice: Math.max(...slices) };
          },
          press(x, y) {
            const p = at(x, y);
            tool.pointerDown(p, 'mouse', none, performance.now());
            tool.pointerUp();
          },
          data: () => c.selection.bytes / 65536,
        };
      });
      const repeat = async (name, body, arg = null) => {
        for (let i = 0; i < 6; i++) {
          const result = await tab.evaluate(body, arg);
          if (i) sample('selection/' + name, result);
          await nextFrame();
        }
      };
      await repeat('lasso', async () => {
        document.querySelector('drawing-app').canvas.deselect();
        const up = await window.selectionBench.lasso(2048, 2048, 1480, 'new');
        return { up, dataTiles: window.selectionBench.data() };
      });
      for (const mode of ['add', 'subtract']) await repeat(mode + '-600', async mode => {
        await window.selectionBench.big();
        return { up: await window.selectionBench.lasso(900, 900, 300, mode) };
      }, mode);
      for (const [command, amount] of [['grow', 8], ['grow', 200], ['shrink', 8], ['shrink', 200], ['soften', 8], ['soften', 100], ['soften', 200]]) {
        await repeat(command + '-' + amount, async ([command, amount]) => {
          const c = document.querySelector('drawing-app').canvas, lib = window.selectionBench;
          await lib.big();
          await lib.options({ amount });
          return { ...await lib.job(() => c.ctx.selectionCommand(command)), dataTiles: lib.data() };
        }, [command, amount]);
      }
      for (const [name, change] of [['connected', { connected: true }], ['anywhere', { connected: false }], ['all-layers', { connected: true, allLayers: true }]]) {
        await repeat('wand-' + name, async change => {
          const lib = window.selectionBench;
          document.querySelector('drawing-app').canvas.deselect();
          await lib.options({ shape: 'wand', smooth: true, tolerance: 32, allLayers: false, ...change });
          return { ...await lib.job(() => lib.press(3900, 40)), dataTiles: lib.data() };
        }, change);
      }
      await repeat('layer-pixels', async () => {
        const c = document.querySelector('drawing-app').canvas;
        return { ...await window.selectionBench.job(() => c.ctx.selectionCommand('layer-pixels')), dataTiles: window.selectionBench.data() };
      });
      for (const shaded of [false, true]) await repeat(shaded ? 'outline-shaded' : 'outline', async shaded => {
        const c = document.querySelector('drawing-app').canvas, ants = c._ants, { clock } = window.selectionBench;
        await window.selectionBench.big();
        c.shadeSelection(shaded);
        ants.stop();
        const first = clock(() => ants.update());
        return { first, again: clock(() => ants._draw(c.shadowRoot.querySelector('#ants'), c._ants._host.view())), tick: clock(() => ants._tick()), view: [c._vw, c._vh] };
      }, shaded);
      await repeat('step', async () => {
        const c = document.querySelector('drawing-app').canvas, { big, clock } = window.selectionBench;
        await big();
        const select = clock(() => c.deselect()), undo = clock(() => c.undo()), redo = clock(() => c.redo());
        return { select, undo, redo };
      });
      await repeat('lift-move-commit', async () => {
        const c = document.querySelector('drawing-app').canvas, { big, clock } = window.selectionBench;
        await big();
        const lift = clock(() => c.nudgeSelection(1, 0));
        c.nudgeSelection(39, 20);
        const commit = clock(() => c.commitTransform());
        if (c.getHistory().at(-1).type !== 'patch') throw new Error('Nothing was moved');
        c.undo();
        return { lift, commit };
      });
      for (const command of ['delete', 'fill']) await repeat(command, async command => {
        const c = document.querySelector('drawing-app').canvas, { big, clock } = window.selectionBench;
        await big();
        const wall = clock(() => c.ctx.selectionCommand(command));
        if (c.getHistory().at(-1).type !== 'patch') throw new Error('Nothing changed');
        c.undo();
        return { wall };
      }, command);
      // A frame of a pan, and one of a stroke, with something selected and without.
      for (const selected of [false, true]) {
        await tab.evaluate(async selected => {
          const c = document.querySelector('drawing-app').canvas;
          await window.selectionBench.big();
          if (!selected) c.deselect();
          c.ctx.setTool('pencil');
          c.ctx.setBrushSize(120);
        }, selected);
        await nextFrame();
        await repeat(selected ? 'frames-selected' : 'frames', async () => {
          const c = document.querySelector('drawing-app').canvas, { clock } = window.selectionBench;
          const v = c.getViewport(), frames = { pan: [], stroke: [] };
          // Drawing is only recorded until a pixel is asked for.
          const frame = () => clock(() => {
            c._composite(false);
            c.mainCanvas.getContext('2d').getImageData(0, 0, 1, 1);
          });
          for (let i = 0; i < 24; i++) {
            c.setViewport({ zoom: v.zoom, panX: v.panX + i % 12, panY: v.panY });
            frames.pan.push(frame());
          }
          c.setViewport({ zoom: v.zoom, panX: v.panX, panY: v.panY });
          c._composite(true);
          const r = c.mainCanvas.getBoundingClientRect();
          const send = (type, x, y) => c.mainCanvas.dispatchEvent(new PointerEvent(type, {
            pointerId: 1, pointerType: 'mouse', button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, composed: true,
            clientX: r.x + v.panX + x * v.zoom, clientY: r.y + v.panY + y * v.zoom,
          }));
          send('pointerdown', 1000, 1000);
          frame();
          for (let i = 1; i < 24; i++) {
            send('pointermove', 1000 + i * 80, 1000 + i * 60);
            frames.stroke.push(frame());
          }
          const up = clock(() => send('pointerup', 2840, 2380));
          c.undo();
          const median = list => list.sort((a, b) => a - b)[list.length >> 1];
          return { pan: median(frames.pan), stroke: median(frames.stroke), up };
        });
      }
      // Not all of one colour, or it wouldn't be flooded without a selection.
      await action('island');
      for (const selected of [false, true]) await repeat(selected ? 'bucket-selected' : 'bucket', async selected => {
        const a = document.querySelector('drawing-app'), c = a.canvas, api = c.ctx;
        api.setActiveLayer(a._state.layers[0].id);
        await window.selectionBench.big();
        if (!selected) c.deselect();
        c.ctx.setTool('fill');
        c.ctx.setStrokeColor('#1155aa');
        await a.updateComplete;
        const start = performance.now();
        await new Promise(resolve => {
          const poll = () => (window.paintPending(c) ? setTimeout(poll) : resolve());
          const r = c.mainCanvas.getBoundingClientRect(), v = c.getViewport();
          const args = { pointerId: 1, pointerType: 'mouse', bubbles: true, composed: true, clientX: r.x + v.panX + 2048 * v.zoom, clientY: r.y + v.panY + 1500 * v.zoom };
          c.mainCanvas.dispatchEvent(new PointerEvent('pointerdown', { ...args, buttons: 1 }));
          c.mainCanvas.dispatchEvent(new PointerEvent('pointerup', args));
          poll();
        });
        const wall = performance.now() - start;
        if (c.getHistory().at(-1).type !== 'patch') throw new Error('Nothing was filled');
        c.undo();
        api.setActiveLayer(a._state.layers.at(-1).id);
        await a.updateComplete;
        return { wall };
      }, selected);
    } else if (group === 'stack' || group === 'stack-stored' || group === 'filters') {
      // Ten layers of 4096 x 4096, by themselves and with masks, clipping,
      // groups and a curve. Builds of before those give the plain ones only.
      // For "filters" the plain ones, with one adjustment or filter at a time.
      const drawing = async mixed => {
        await fixture(4096, 4096, 10);
        const [has, needs] = await tab.evaluate(async mixed => {
          const a = document.querySelector('drawing-app'), c = a.canvas, side = 4096;
          a._state.layers.slice(1).forEach(({ canvas }, i) => {
            const ctx = canvas.getContext('2d'), wash = ctx.createLinearGradient(0, 0, side, side);
            wash.addColorStop(0, 'hsl(' + i * 40 + ' 70% 55% / .9)');
            wash.addColorStop(1, 'hsl(' + (i * 40 + 120) + ' 70% 45% / .4)');
            ctx.fillStyle = wash;
            ctx.fillRect(i * 60, i * 40, side - i * 120, side - i * 80);
          });
          if (mixed) {
            if (!c.ctx.addAdjustment) return [0, 0];
            const [paper, masked, base, multiplied, clipped, one, two, three, screen, top] = a._state.layers;
            c.ctx.layerCommand('add-mask', [masked.id]);
            await a.updateComplete;
            const { mask: full } = a._state.layers[1], { constructor: Mask } = full.mask;
            const soft = Mask.tiles(side, side, Array.from({ length: 256 }, (_, tile) => (
              Uint8Array.from({ length: 65536 }, (_, i) => 128 + 120 * Math.sin(((tile & 15) * 256 + i % 256) / 300) * Math.cos(((tile >> 4) * 256 + (i >> 8)) / 250)))));
            c.ctx.setActiveLayer(top.id);
            await a.updateComplete;
            c.ctx.addAdjustment('curves');
            await a.updateComplete;
            const curve = a._state.layers.at(-1), mask = { ...full, mask: soft };
            const { settings } = curve.adjustment, group = { kind: 'group', visible: true, opacity: 1 };
            const layers = [
              paper, { ...masked, mask }, base, { ...multiplied, clipped: true, blendMode: 'multiply' }, { ...clipped, clipped: true },
              ...[one, two, three].map(layer => ({ ...layer, parent: 'isolated' })), { ...group, id: 'isolated', name: 'Isolated', blendMode: 'normal', opacity: 0.8 },
              { ...screen, parent: 'passed', blendMode: 'screen' }, { ...group, id: 'passed', name: 'Passed', blendMode: 'pass-through' }, top,
              { ...curve, mask, adjustment: { ...curve.adjustment, settings: { ...settings, rgb: [[0, 0], [96, 140], [255, 255]] } } },
            ];
            a._state = { ...a._state, layers };
            c.ctx.editAdjustment(null);
          }
          c.setHistory([], -1);
          c.ctx.setActiveLayer(a._state.layers[2].id);
          await a.updateComplete;
          await c.updateComplete;
          return [a._state.layers.length, mixed ? 13 : 10];
        }, mixed);
        if (has && has !== needs) throw new Error('Not the drawing meant');
        await nextFrame();
        return has > 0;
      };
      const install = () => tab.evaluate(() => {
        const a = document.querySelector('drawing-app'), c = a.canvas, main = c.mainCanvas;
        const clock = run => {
          const start = performance.now();
          run();
          // (As in `action`, what waits is done at once.)
          c.longWork?.runWaiting();
          return performance.now() - start;
        };
        const frame = () => new Promise(requestAnimationFrame);
        const probe = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
        window.stackBench = {
          clock,
          // Drawing is only recorded until a pixel is asked for, and not of the display itself, which would then leave the GPU.
          shown: run => clock(() => {
            run?.();
            c.longWork?.runWaiting();
            c._composite(false);
            probe.drawImage(main, 0, 0, 1, 1, 0, 0, 1, 1);
            probe.getImageData(0, 0, 1, 1);
          }),
          median: list => [...list].sort((a, b) => a - b)[list.length >> 1],
          // As with a slider of the panel.
          hold: down => window.dispatchEvent(
            new PointerEvent(down ? 'pointerdown' : 'pointerup', { pointerId: 7, pointerType: 'mouse', isPrimary: true, buttons: down ? 1 : 0 })),
          send(type, x, y) {
            const r = main.getBoundingClientRect(), v = c.getViewport();
            main.dispatchEvent(new PointerEvent(type, {
              pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, composed: true,
              clientX: r.x + v.panX + x * v.zoom, clientY: r.y + v.panY + y * v.zoom,
            }));
          },
          /** Until nothing is left to be made: how long that takes, till when it is shown reduced, and the longest wait for a frame. */
          async settled() {
            const start = performance.now(), view = c._stackView;
            let last = start, longest = 0, sharp = 0;
            while (view?.active && !view._full?.isDone) {
              await frame();
              const now = performance.now();
              longest = Math.max(longest, now - last);
              last = now;
              if (view._showsReduced) sharp = now - start;
            }
            return { sharp, all: last - start, longest };
          },
        };
      });
      const repeat = async (name, body, arg = null, times = 6) => {
        for (let i = 0; i < times; i++) {
          const result = await tab.evaluate(body, arg);
          if (i || times === 1) sample(name, result);
          await tab.evaluate(() => window.stackBench.settled());
          await nextFrame();
        }
      };
      // Over all ten, or for one of them alone; and what older builds have, to compare with.
      // Those that look around with what they are set to, as near ones and far ones are made in different ways.
      if (group === 'filters') for (const [type, isForOne, set] of [
        ['curves'], ['posterize'], ['threshold'], ['gradient-map'], ['noise'], ['noise', true], ['sharpen'], ['pixelate'],
        ['blur', false, { radius: 2 }], ['blur', false, { radius: 30 }], ['blur', false, { radius: 100 }], ['blur', true, { radius: 2 }], ['blur', true, { radius: 30 }],
      ]) {
        const name = type + (set ? '-' + Object.values(set).join('-') : '') + (isForOne ? '-for-one' : '');
        await install();
        await drawing(false);
        const isThere = await tab.evaluate(async ([type, isForOne, set]) => {
          const a = document.querySelector('drawing-app'), c = a.canvas, { layers } = a._state;
          c.ctx.setActiveLayer(layers[isForOne ? 2 : 9].id);
          try {
            c.ctx.addAdjustment(type);
          } catch {
            return false; // by a build that hasn't got it
          }
          await a.updateComplete;
          const added = a._state.layers.find(({ kind }) => kind === 'adjustment');
          if (!added) return false;
          if (added.clipped && !isForOne) c.ctx.layerCommand('clip', [added.id]);
          await a.updateComplete;
          if (!!a._state.layers.find(({ id }) => id === added.id).clipped !== !!isForOne) throw new Error('For another layer than meant');
          // (New curves change nothing.)
          if (set || type === 'curves') c.ctx.setAdjustment(added.id, { ...added.adjustment.settings, ...(set ?? { rgb: [[0, 0], [96, 140], [255, 255]] }) }, true);
          c.ctx.setActiveLayer(layers[2].id);
          await a.updateComplete;
          await window.stackBench.settled();
          const [all, without] = [undefined, new Set([added.id])].map(leaveOut => (
            c.renderFlattened(null, leaveOut, 256).getContext('2d').getImageData(0, 0, 256, 256).data));
          if (all.every((v, i) => v === without[i])) throw new Error('It changes nothing');
          return true;
        }, [type, isForOne, set]);
        if (!isThere) continue;
        await repeat(name + '/stroke', async () => {
          const c = document.querySelector('drawing-app').canvas, { shown, send, median, settled } = window.stackBench;
          c.ctx.setTool('pencil');
          c.ctx.setBrushSize(120);
          await c.updateComplete;
          shown();
          await settled();
          const stroke = [], down = shown(() => send('pointerdown', 1000, 1000));
          for (let i = 1; i < 24; i++) stroke.push(shown(() => send('pointermove', 1000 + i * 80, 1000 + i * 60)));
          const up = shown(() => send('pointerup', 2840, 2380));
          if (c.getHistory().at(-1)?.type !== 'patch') throw new Error('Nothing was painted');
          return { down, stroke: median(stroke), up, undo: shown(() => c.undo()) };
        });
        await repeat(name + '/slider', async radius => {
          const a = document.querySelector('drawing-app'), c = a.canvas, { shown, hold, median, settled } = window.stackBench, { id, adjustment } = a._state.layers.find(({ kind }) => kind === 'adjustment');
          hold(true);
          const steps = [];
          for (let i = 0; i < 16; i++) {
            c.ctx.setAdjustment(id, {
              ...adjustment.settings, rgb: [[0, 0], [96, 100 + i * 4], [255, 255]], levels: 3 + i, level: 60 + i, amount: 10 + i, reverse: i % 2 > 0,
              radius: radius * (1 - i / 32), size: 8 + i,
            }, false);
            await a.updateComplete;
            steps.push(shown());
          }
          hold(false);
          return { first: steps[0], step: median(steps), scale: c._stackView._showsReduced ? c._stackView._reduced.scale : 1, ...await settled() };
        }, set?.radius ?? 5);
        // In one go: how long slices take is mostly a matter of how many frames they are spread over, whatever the kind.
        await repeat(name + '/whole', async () => {
          const c = document.querySelector('drawing-app').canvas, { clock, shown } = window.stackBench;
          c._stackView.free();
          const wall = clock(() => c.renderFlattened(null).getContext('2d').getImageData(0, 0, 1, 1));
          shown(); // which has the picture made again
          return { wall };
        });
      } else for (const mixed of [false, true]) {
        const kind = mixed ? 'mixed' : 'plain';
        await install();
        if (!await drawing(mixed)) continue;
        if (group === 'stack-stored') {
          sample(kind + '/save-all', await action('save'));
          await repeat(kind + '/save-a-dab', async () => {
            const a = document.querySelector('drawing-app'), c = a.canvas, { clock, send } = window.stackBench;
            c.ctx.setTool('pencil');
            send('pointerdown', 1500, 1500);
            send('pointerup', 1500, 1500);
            const start = performance.now();
            const sync = clock(() => { window.saving = a._save(true); });
            await window.saving;
            return { sync, wall: performance.now() - start };
          });
          for (let i = 0; i < 3; i++) {
            const start = Date.now();
            await tab.reload();
            const loaded = await tab.evaluate(() => window.benchReady);
            const [layers, wall] = await tab.evaluate(async start => {
              const a = document.querySelector('drawing-app');
              a.canvas.mainCanvas.getContext('2d').getImageData(0, 0, 1, 1);
              return [a._state.layers.length, Date.now() - start];
            }, start);
            if (layers !== (mixed ? 13 : 10)) throw new Error('Loaded ' + layers + ' layers');
            sample(kind + '/load', { loaded, wall });
          }
          continue;
        }
        await repeat(kind + '/frames', async () => {
          const c = document.querySelector('drawing-app').canvas, { shown, send, median, clock, settled } = window.stackBench, v = c.getViewport();
          c.ctx.setTool('pencil');
          c.ctx.setBrushSize(120);
          await c.updateComplete;
          await settled();
          const pan = [], stroke = [];
          for (let i = 0; i < 24; i++) pan.push(shown(() => c.setViewport({ zoom: v.zoom, panX: v.panX + i % 12, panY: v.panY })));
          c.setViewport({ zoom: v.zoom, panX: v.panX, panY: v.panY });
          shown();
          const down = shown(() => send('pointerdown', 1000, 1000));
          for (let i = 1; i < 24; i++) stroke.push(shown(() => send('pointermove', 1000 + i * 80, 1000 + i * 60)));
          const up = shown(() => send('pointerup', 2840, 2380));
          if (c.getHistory().at(-1)?.type !== 'patch') throw new Error('Nothing was painted');
          const undo = shown(() => c.undo()), redo = shown(() => c.redo());
          c.undo();
          return { pan: median(pan), down, stroke: median(stroke), up, undo, redo };
        });
        for (const [name, at] of [['opacity', 2], ['opacity-top', mixed ? 11 : 9]]) await repeat(kind + '/' + name, async at => {
          const a = document.querySelector('drawing-app'), c = a.canvas, { shown, hold, median, settled } = window.stackBench, { id } = a._state.layers[at];
          c.ctx.setActiveLayer(id);
          await a.updateComplete;
          shown();
          await settled();
          hold(true);
          const steps = [];
          for (let i = 0; i < 16; i++) {
            c.ctx.setLayerOpacity(id, 0.9 - i * 0.02);
            await a.updateComplete;
            steps.push(shown());
          }
          const [first] = steps;
          hold(false);
          const { sharp, all, longest } = await settled();
          return { first, step: median(steps), sharp, all, longest };
        }, at);
        await repeat(kind + '/eye', async () => {
          const a = document.querySelector('drawing-app'), c = a.canvas, { shown, settled } = window.stackBench, { id, visible } = a._state.layers[1];
          c.ctx.setLayerVisibility(id, !visible);
          await a.updateComplete;
          return { first: shown(), ...await settled() };
        });
        sample(kind + '/export', await action('export'));
        if (mixed) {
          for (const side of [120, 200, 400, 800]) await repeat('mixed/region-' + side, side => {
            const c = document.querySelector('drawing-app').canvas;
            return { shown: window.stackBench.shown(() => c._stackView._full.mark({ x: 1700, y: 1700, w: side, h: side })) };
          }, side);
          await repeat('mixed/anew', async () => {
            const c = document.querySelector('drawing-app').canvas, { shown, settled } = window.stackBench;
            c._stackView.free();
            return { first: shown(), ...await settled() };
          });
          await repeat('mixed/curve', async () => {
            const a = document.querySelector('drawing-app'), c = a.canvas, { shown, hold, median, settled } = window.stackBench, { id, adjustment } = a._state.layers.at(-1);
            hold(true);
            const steps = [];
            for (let i = 0; i < 16; i++) {
              c.ctx.setAdjustment(id, { ...adjustment.settings, rgb: [[0, 0], [96, 100 + i * 4], [255, 255]] }, false);
              await a.updateComplete;
              steps.push(shown());
            }
            hold(false);
            return { first: steps[0], step: median(steps), scale: c._stackView._showsReduced ? c._stackView._reduced.scale : 1, ...await settled() };
          });
          await repeat('mixed/mask-stroke', async () => {
            const a = document.querySelector('drawing-app'), c = a.canvas, { shown, send, median, settled } = window.stackBench;
            c.ctx.editMask(a._state.layers[1].id, true);
            c.ctx.setTool('pencil');
            c.ctx.setBrushSize(120);
            c.ctx.setMaskColor('#404040');
            await a.updateComplete;
            shown();
            await settled();
            const stroke = [], down = shown(() => send('pointerdown', 1000, 1000));
            for (let i = 1; i < 24; i++) stroke.push(shown(() => send('pointermove', 1000 + i * 80, 1000 + i * 60)));
            const up = shown(() => send('pointerup', 2840, 2380));
            const undo = shown(() => c.undo());
            return { down, stroke: median(stroke), up, undo };
          });
        }
        // Eight layers in a group, or all of the drawing but its paper, moved and turned.
        if (!await tab.evaluate(async mixed => {
          const a = document.querySelector('drawing-app'), c = a.canvas;
          if (!c.ctx.moveLayers) return false;
          const { layers } = a._state;
          c.ctx.layerCommand('group', (mixed ? layers.slice(1) : layers.slice(1, 9)).filter(({ parent }) => !parent).map(({ id }) => id));
          await a.updateComplete;
          await window.stackBench.settled();
          return true;
        }, mixed)) continue;
        await repeat(kind + '/group-move', async () => {
          const a = document.querySelector('drawing-app'), c = a.canvas, { shown, send, median, settled } = window.stackBench;
          c.ctx.setTool('move');
          await a.updateComplete;
          shown();
          await settled();
          const steps = [], down = shown(() => send('pointerdown', 2000, 2000));
          for (let i = 1; i < 16; i++) steps.push(shown(() => send('pointermove', 2000 + i * 20, 2000 + i * 10)));
          const up = shown(() => send('pointerup', 2300, 2150));
          if (c.getHistory().at(-1)?.type !== 'move') throw new Error('Nothing was moved');
          const rest = await settled(), undo = shown(() => c.undo());
          return { down, first: steps[0], step: median(steps), up, ...rest, undo };
        }, null, 4);
        await repeat(kind + '/group-turn', async () => {
          const a = document.querySelector('drawing-app'), c = a.canvas, { shown, hold, median, settled } = window.stackBench;
          const begin = shown(() => c.enterTransformMode());
          hold(true);
          const steps = [];
          for (let i = 1; i < 16; i++) steps.push(shown(() => c.setTransformValue('rotation', i)));
          hold(false);
          const commit = shown(() => c.commitTransform());
          const rest = await settled(), undo = shown(() => c.undo());
          return { begin, first: steps[0], step: median(steps), commit, ...rest, undo };
        }, null, 4);
        await repeat(kind + '/merge-group', async () => {
          const a = document.querySelector('drawing-app'), c = a.canvas, { clock } = window.stackBench;
          const merge = clock(() => c.ctx.layerCommand('merge'));
          await a.updateComplete;
          const undo = clock(() => c.undo());
          await a.updateComplete;
          return { merge, undo };
        }, null, 4);
      }
    } else if (group === 'files') {
      // Eight layers of 4096 x 4096 as a Ketchup file and as a PSD, written and
      // opened again as a person does it, by way of the dialogs.
      await fixture(4096, 4096, 8);
      await tab.evaluate(async () => {
        const a = document.querySelector('drawing-app'), side = 4096;
        let seed = 7;
        const random = () => {
          seed = (seed * 1664525 + 1013904223) >>> 0;
          return seed / 4294967296;
        };
        a._state.layers.forEach(({ canvas }, i) => {
          const ctx = canvas.getContext('2d');
          ctx.lineCap = 'round';
          for (let k = 0; i && k < 60; k++) {
            ctx.strokeStyle = 'hsla(' + random() * 360 + ',70%,' + (30 + random() * 40) + '%,' + (0.2 + random() * 0.8) + ')';
            ctx.lineWidth = 10 + random() * side / 12;
            ctx.shadowBlur = k % 3 ? 0 : 30;
            ctx.shadowColor = ctx.strokeStyle;
            ctx.beginPath();
            ctx.moveTo(random() * side, random() * side);
            ctx.bezierCurveTo(...Array.from({ length: 6 }, () => random() * side));
            ctx.stroke();
          }
        });
        a._state = { ...a._state, layers: a._state.layers.map((layer, i) => ({ ...layer, blendMode: i % 4 === 2 ? 'multiply' : 'normal', opacity: i % 3 ? 1 : 0.8 })) };
        a.canvas.setHistory([], -1);
        await a.updateComplete;
        const dialog = name => a.shadowRoot.querySelector(name), long = [];
        new PerformanceObserver(list => long.push(...list.getEntries().map(({ duration }) => duration))).observe({ entryTypes: ['longtask'] });
        window.filesBench = {
          kept: {},
          pause: ms => new Promise(resolve => setTimeout(resolve, ms)),
          /** How long until `run` is done, and how much of that in tasks of more than 50 ms, and in the longest. */
          async timed(run) {
            long.length = 0;
            const start = performance.now(), more = await run(), wall = performance.now() - start;
            await this.pause(100);
            return { wall, long: long.reduce((sum, ms) => sum + ms, 0), longest: Math.max(0, ...long), ...more };
          },
          /** Opens a file, past what it asks: when that was there, if it was, and when all of it was in. */
          async open(file) {
            const was = a._currentProject.id, start = performance.now(), opening = a.openFiles([file]), ui = dialog('open-file-dialog');
            let done = false, asked = 0;
            opening.finally(() => { done = true; });
            while (!done) {
              const go = !asked && [...ui.shadowRoot.querySelectorAll('footer .primary')].find(button => button.textContent.trim().startsWith('Open') && button.ariaDisabled !== 'true');
              if (go) {
                asked = performance.now() - start;
                go.click();
              }
              await this.pause(5);
            }
            if (a._currentProject.id === was || a._state.layers.length !== 8) throw new Error('Not opened: ' + (ui.shadowRoot.querySelector('dialog')?.textContent ?? '').trim());
            ui.finish?.();
            return { asked };
          },
        };
      });
      await action('save');
      for (let i = 0; i < 3; i++) {
        sample('files/save-a-copy', await tab.evaluate(() => {
          const a = document.querySelector('drawing-app'), bench = window.filesBench;
          return bench.timed(async () => {
            a.canvas.ctx.projectCommand('save-copy');
            const dialog = a.shadowRoot.querySelector('save-file-dialog');
            while (!dialog._copy) await bench.pause(5);
            bench.kept.copy = dialog._copy.file;
            dialog.dismiss();
            return { MB: bench.kept.copy.size / 1e6 };
          });
        }));
        sample('files/export-psd', await tab.evaluate(() => {
          const a = document.querySelector('drawing-app'), bench = window.filesBench;
          return bench.timed(async () => {
            bench.kept.psd = await a.exportImage({ type: 'image/vnd.adobe.photoshop' });
            return { MB: bench.kept.psd.size / 1e6 };
          });
        }));
        for (const [name, kept] of [['copy.ketchup', 'copy'], ['copy.psd', 'psd']]) {
          sample('files/open-' + (kept === 'copy' ? 'a-copy' : 'psd'), await tab.evaluate(([name, kept]) => {
            const bench = window.filesBench;
            return bench.timed(() => bench.open(new File([bench.kept[kept]], name)));
          }, [name, kept]));
          await action('save');
        }
      }
    } else if (group === 'smudge' || group === 'liquify') {
      // Over ten layers of 4096², beside the eraser at half the size that Smudge has; with a kaleidoscope's copies too. Builds of before each tool give the others only.
      await fixture(4096, 4096, 10);
      await tab.evaluate(() => { const c = document.querySelector('drawing-app').canvas; c.ctx.setActiveLayer(c.ctx.state.layers[4].id); });
      const cases = group === 'liquify' ? [
        ['push-300', 'push', 300], ['push-500', 'push', 500], ['push-1000', 'push', 1000],
        ['twirl-500', 'twirl-right', 500], ['twirl-1000', 'twirl-right', 1000], ['bloat-1000', 'bloat', 1000],
        ['push-500-of-8', 'push', 500, { mode: 'kaleidoscope', slices: 4, mirrorSlices: true, guides: false }],
      ] : [
        ['eraser-150', 'eraser', 150], ['smudge-150', 'smudge', 150], ['smudge-300', 'smudge', 300],
        ['smudge-300-of-8', 'smudge', 300, { mode: 'kaleidoscope', slices: 4, mirrorSlices: true, guides: false }],
        ['smudge-300-of-32', 'smudge', 300, { mode: 'kaleidoscope', slices: 16, mirrorSlices: true, guides: false }],
      ];
      for (const [name, does, size, symmetry] of cases) for (let i = 0; i < 3; i++) {
        const result = await tab.evaluate(async ([does, size, symmetry]) => {
          const a = document.querySelector('drawing-app'), c = a.canvas, canvas = c.mainCanvas, box = canvas.getBoundingClientRect();
          const tool = does === 'smudge' || does === 'eraser' ? does : 'liquify';
          if (tool === 'smudge' && !c.ctx.setSmudge || tool === 'liquify' && !c.ctx.setLiquify) return null;
          c.ctx.setSymmetry(symmetry ?? { mode: 'off' });
          c.ctx.setTool(tool);
          if (tool === 'smudge') c.ctx.setSmudge({ size, strength: 80, softness: 50 });
          else if (tool === 'liquify') c.ctx.setLiquify({ way: does, size, strength: 80 });
          else c.ctx.setBrushSize(size);
          const frame = () => new Promise(r => requestAnimationFrame(r));
          for (let i = 0; i < 5; i++) await frame();
          canvas.setPointerCapture = canvas.releasePointerCapture = () => {};
          const send = (type, i) => {
            const start = performance.now();
            canvas.dispatchEvent(new PointerEvent(type, {
              bubbles: true, composed: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1,
              clientX: box.x + box.width / 2 - 120 + i * 6, clientY: box.y + box.height / 2 + 60 * Math.sin(i / 9), pressure: 0.5,
            }));
            return performance.now() - start;
          };
          const dabs = [0], lay = c._layDabs;
          if (lay) c._layDabs = function (...args) {
            const start = performance.now(), left = lay.apply(this, args);
            dabs.push(performance.now() - start);
            return left;
          };
          const press = send('pointerdown', 0), gaps = [];
          let last = await frame();
          for (let i = 1; i <= 40; i++) {
            send('pointermove', i);
            const now = await frame();
            gaps.push(now - last);
            last = now;
          }
          const start = performance.now(), up = send('pointerup', 40);
          while (c.laysOn) await frame();
          const all = performance.now() - start;
          delete c._layDabs;
          if ((c.openStep ?? c.getHistory().at(-1))?.type !== 'patch') throw new Error('Nothing was painted');
          c.undo();
          gaps.sort((x, y) => x - y);
          return { press, frame: gaps[20], longestFrame: gaps.at(-1), dabs: Math.max(...dabs), up, all };
        }, [does, size, symmetry]);
        if (result && i) sample(name, result);
      }
    } else if (group === 'liquify-stored') {
      // Half of a page of 4096² bent and saved, then a press at one end of it, then Done.
      await fixture(4096, 4096);
      const bend = rows => tab.evaluate(async rows => {
        const a = document.querySelector('drawing-app'), c = a.canvas;
        if (!c.hasOpenWork) {
          const ctx = a._state.layers[0].canvas.getContext('2d');
          for (let i = 0; i < 4000; i++) {
            ctx.fillStyle = 'hsl(' + i * 37 % 360 + ' 70% 55%)';
            ctx.fillRect(i * 997 % 4096, i * 1663 % 4096, 40 + i % 90, 30 + i % 70);
          }
          c.setHistory([], -1);
          c.ctx.setTool('liquify');
          c.ctx.setLiquify({ way: 'push', size: 600, strength: 80 });
        }
        const canvas = c.mainCanvas, box = canvas.getBoundingClientRect(), { zoom, panX, panY } = c.getViewport();
        canvas.setPointerCapture = canvas.releasePointerCapture = () => {};
        const start = performance.now();
        for (const [y, from, to] of rows) {
          for (let x = from; x <= to; x += 60) {
            canvas.dispatchEvent(new PointerEvent(x === from ? 'pointerdown' : 'pointermove', {
              bubbles: true, composed: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: x === from ? 0 : -1, buttons: 1,
              clientX: box.x + panX + x * zoom, clientY: box.y + panY + y * zoom, pressure: 0.5,
            }));
            await new Promise(requestAnimationFrame);
          }
          canvas.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, composed: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 0 }));
          while (c.laysOn) await new Promise(requestAnimationFrame);
        }
        const { parts = [] } = c.openStep;
        return { wall: performance.now() - start, tiles: 1 + parts.length };
      }, rows);
      sample('bent/half', await bend([[300, 200, 3900], [800, 200, 3900], [1300, 200, 3900], [1800, 200, 3900]]));
      sample('save/half', await action('save'));
      sample('bent/one', await bend([[300, 300, 480]]));
      sample('save/one', await action('save'));
      await tab.evaluate(() => document.querySelector('drawing-app').canvas.acceptOpenWork());
      sample('save/done', await action('save'));
    } else if (group === 'gradient') {
      // Drawn over a page of 4096², alone and as the fifth of ten layers: while it is held, let go of, taken back and laid anew, and kept.
      for (const layers of [1, 10]) {
        await fixture(4096, 4096, layers);
        await tab.evaluate(() => { const c = document.querySelector('drawing-app').canvas; c.ctx.setActiveLayer(c.ctx.state.layers[Math.min(4, c.ctx.state.layers.length - 1)].id); });
        for (const kind of ['linear', 'radial', 'reflected', 'angle']) for (let i = 0; i < 3; i++) {
          const result = await tab.evaluate(async kind => {
            const a = document.querySelector('drawing-app'), c = a.canvas, canvas = c.mainCanvas, box = canvas.getBoundingClientRect(), before = c.getHistoryIndex();
            c.ctx.setTool('gradient');
            c.ctx.setGradient({ kind });
            const frame = () => new Promise(r => requestAnimationFrame(r));
            for (let i = 0; i < 5; i++) await frame();
            canvas.setPointerCapture = canvas.releasePointerCapture = () => {};
            const send = (type, i) => canvas.dispatchEvent(new PointerEvent(type, {
              bubbles: true, composed: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1,
              clientX: box.x + box.width / 2 - 160 + i * 6, clientY: box.y + box.height / 2 - 80 + i * 3,
            }));
            /** Until what goes on behind the sign is done and seen. */
            const timed = async run => {
              const start = performance.now();
              run();
              do await frame(); while (a._longWork.waiting);
              return performance.now() - start;
            };
            send('pointerdown', 0);
            const gaps = [];
            let last = await frame();
            for (let i = 1; i <= 40; i++) {
              send('pointermove', i);
              const now = await frame();
              gaps.push(now - last);
              last = now;
            }
            const up = await timed(() => send('pointerup', 40));
            if (c.openStep?.type !== 'patch') throw new Error('Nothing was laid');
            const undo = await timed(() => c.undo()), redo = await timed(() => c.redo()), done = await timed(() => c.acceptOpenWork());
            if (c.getHistoryIndex() !== before + 1) throw new Error('Nothing was kept');
            await timed(() => c.undo());
            gaps.sort((x, y) => x - y);
            return { frame: gaps[20], longestFrame: gaps.at(-1), up, undo, redo, done };
          }, kind);
          if (i) sample(kind + '/' + layers, result);
        }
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
    return { group: request, initialReady, rows };
  } finally {
    await context.close();
  }
}
