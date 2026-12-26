const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const pkg = require('../desktop/package.json');

// Run the packaged update setup without starting Electron, scheduling checks or contacting GitHub.
function setup(env) {
  const main = fs.readFileSync(path.join(__dirname, '../desktop/main.js'), 'utf8');
  const body = main.match(/^function setupUpdates\(\) \{[\s\S]*?^\}/m)[0];
  const updater = {
    allowPrerelease: true, // electron-updater's default for a version ending in -1
    setFeedURL(feed) { this.feed = feed; },
    on() {},
  };
  vm.runInNewContext(body + '\nsetupUpdates();', {
    app: { isPackaged: true }, process: { env }, updatedFrom: () => null,
    require: () => ({ autoUpdater: updater }), ipcMain: { handle() {} },
    menu() {}, setTimeout() {}, setInterval() {},
  });
  return updater;
}

test('packaged builds follow the latest published fork release across numeric build suffixes', () => {
  const { provider, owner, repo, channel } = pkg.build.publish;
  assert.equal(provider, 'github');
  assert.equal(`${owner}/${repo}`, 'QAbot-zh/textfold');
  assert.equal(pkg.repository, `github:${owner}/${repo}`);
  assert.equal(channel ?? 'latest', 'latest');
  const updater = setup({});
  assert.equal(updater.feed, undefined);
  assert.equal(updater.allowPrerelease, false);
  assert.equal(updater.autoDownload, false);
});

test('an explicit test feed still overrides the packaged GitHub source', () => {
  const url = 'http://127.0.0.1:8000/';
  const updater = setup({ TEXTFOLD_UPDATES: url });
  assert.equal(updater.feed.provider, 'generic');
  assert.equal(updater.feed.url, url);
  assert.equal(updater.autoDownload, false);
});
