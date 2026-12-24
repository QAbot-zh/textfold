const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const reader = fs.readFileSync(path.join(__dirname, '..', 'textfold', 'web', 'reader.js'), 'utf8');
const part = (from, to) => reader.slice(reader.indexOf(from), reader.indexOf(to, reader.indexOf(from)));

test('PDF text is drawn once when both the canvas and the word index have reached the page', async () => {
  const layers = [];
  class TextLayer {
    constructor(options) { layers.push(options); }
    async render() {}
  }
  const drawText = vm.runInNewContext(part('async function drawText(p)', 'async function drawPage(p)') +
    '\ndrawText', { cmp: { lib: { TextLayer } } });
  for (const first of ['canvas', 'index']) {
    const content = { items: [{ str: 'A short passage' }] };
    const p = { vp: { rawDims: { pageWidth: 600, pageHeight: 800 } }, text: { style: {} } };
    if (first === 'canvas') p.drawn = 1; else p.content = content;
    const before = layers.length;
    await drawText(p);
    assert.equal(layers.length, before);
    p.drawn = 1;
    p.content = content;
    await drawText(p);
    p.drawn = 2;   // a zoom redraws the canvas
    await drawText(p);
    assert.equal(layers.length, before + 1);
    assert.equal(layers[before].textContentSource, content);
    assert.equal(layers[before].container, p.text);
    assert.equal(layers[before].viewport, p.vp);
  }
});

test('copy sends only the selected PDF text and only double-click follows a paragraph', () => {
  const handlers = {}, calls = [], el = {
    dataset: { n: '1' }, contains: node => node === 'pdf', getBoundingClientRect: () => ({ left: 10, top: 20 }),
  };
  const span = { boxes: [{ page: 1, x: 40, y: 60, w: 80, h: 12 }] };
  const target = { closest: () => null };
  const sel = { anchorNode: 'pdf', focusNode: 'pdf', toString: () => '部分\n原文', removeAllRanges: () => calls.push('clear') };
  const scroller = { addEventListener: (name, fn) => { handlers[name] = fn; }, contains: el.contains };
  vm.runInNewContext(part('function onPageCopy(e)', '// ── the legend') +
    part("scroller.addEventListener('scroll', () => requestAnimationFrame(pageCount)", "document.documentElement.classList.add('compare')"), {
    scroller, getSelection: () => sel, cmp: { grams: new Map(), scale: 2, layout: new Map([['u', span]]) },
    unitEl: new Map([['u', target]]), setPageMarks: (s, how) => calls.push([s, how]), go: node => calls.push(node),
  });
  const copy = { currentTarget: scroller, clipboardData: { setData: (...args) => calls.push(args) }, preventDefault: () => calls.push('prevent') };
  handlers.copy(copy);
  assert.deepEqual(calls.splice(0), [['text/plain', '部分\n原文'], 'prevent']);
  sel.focusNode = 'outside';
  handlers.copy(copy);
  assert.deepEqual(calls, []);
  assert.equal(handlers.click, undefined);
  sel.focusNode = 'pdf';
  const event = { target: { closest: () => el }, clientX: 110, clientY: 150 };
  handlers.dblclick({ ...event, clientX: 15 });
  assert.deepEqual(calls, []);
  handlers.dblclick(event);
  assert.deepEqual(calls, ['clear', [span, 'transient'], target]);
});

test('PDF selection and flash expiry clear marks without erasing a newer paragraph', () => {
  const timers = new Set(), listeners = {};
  const marks = { replaceChildren(...nodes) { this.nodes = nodes; } };
  const page = { n: 1, marks }, span = { boxes: [{ page: 1, x: 5, y: 6, w: 30, h: 10 }] };
  const cmp = { pages: [page], scale: 1, grams: new Map(), scroller: { contains: node => node === 'pdf' } };
  const sel = { isCollapsed: true, anchorNode: 'pdf' };
  const { setPageMarks, paintMarks, followNow } = vm.runInNewContext(
    part('function setPageMarks(', 'let followTimer =') + '\n({ setPageMarks, paintMarks, followNow })', {
      cmp, getSelection: () => sel, h: (tag, className) => ({ className, style: {} }),
      document: { addEventListener: (type, fn) => { listeners[type] = fn; } },
      setTimeout: fn => { timers.add(fn); return fn; }, clearTimeout: fn => timers.delete(fn),
      unitAtReading: () => assert.fail('automatic scroll replaced the flash or PDF selection'),
    });
  setPageMarks(span, 'transient');
  followNow();
  assert.equal(marks.nodes.length, 1);
  for (const expire of timers) expire();
  paintMarks(page);   // a zoom after expiry must not bring back the old mark
  assert.equal(marks.nodes.length, 0);

  setPageMarks(span, 'transient');
  setPageMarks(span, 'pick');
  assert.equal(timers.size, 0);
  sel.isCollapsed = false;
  sel.anchorNode = 'reader';
  listeners.selectionchange();
  assert.equal(marks.nodes.length, 1);
  sel.anchorNode = 'pdf';
  listeners.selectionchange();
  followNow();
  assert.equal(marks.nodes.length, 0);
  assert.equal(cmp.current, null);
});
