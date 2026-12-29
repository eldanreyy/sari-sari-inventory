// Drives Microsoft Edge without a window, for app.test.js. Each device has its own storage, like a separate computer.
import {spawn} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
export const sleep = ms => new Promise(done => setTimeout(done, ms));
export async function until(check, what, ms = 10000) {
  let last;
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) {
    try {if (last = await check()) return last} catch (e) {last = e}
  }
  throw new Error('Waited too long for ' + what + '. Last: ' + (last?.message || last));
}

export async function openEdge() {
  const folder = mkdtempSync(join(tmpdir(), 'sarisari-edge-'));
  const edge = spawn(EDGE, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + folder, '--no-first-run', 'about:blank'], {stdio: 'ignore'});
  const [port, path] = await until(() => readFileSync(join(folder, 'DevToolsActivePort'), 'utf8').split('\n'), 'Edge');
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`), waiting = new Map(), listeners = [];
  await new Promise((done, fail) => {socket.onopen = done; socket.onerror = fail});
  let count = 0;
  socket.onmessage = ({data}) => {
    const m = JSON.parse(data);
    if (!m.id) return listeners.forEach(listen => listen(m));
    const {done, fail} = waiting.get(m.id);
    waiting.delete(m.id);
    if (m.error) fail(new Error(m.error.message)); else done(m.result);
  };
  const send = (method, params = {}, sessionId) => new Promise((done, fail) => {
    waiting.set(++count, {done, fail});
    socket.send(JSON.stringify({id: count, method, params, sessionId}));
  });

  const downloads = join(folder, 'downloads'); // Not the Downloads folder of whoever runs the tests.
  mkdirSync(downloads);

  async function device(url, width = 1100, android = false, sameAs) {
    // Another tab of the same device if sameAs is given.
    const browserContextId = sameAs?.context || (await send('Target.createBrowserContext')).browserContextId;
    if (!sameAs) await send('Browser.setDownloadBehavior', {behavior: 'allow', downloadPath: downloads, browserContextId});
    const {targetId} = await send('Target.createTarget', {url: 'about:blank', browserContextId});
    const {sessionId} = await send('Target.attachToTarget', {targetId, flatten: true});
    const tell = (method, params) => send(method, params, sessionId), problems = [];
    listeners.push(m => {
      if (m.sessionId !== sessionId) return;
      if (m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') problems.push(m.params.args.map(a => a.value ?? a.description).join(' '));
      if (m.method === 'Page.javascriptDialogOpening') tell('Page.handleJavaScriptDialog', {accept: true});
    });
    for (const part of ['Page', 'Runtime', 'Network', 'DOM']) await tell(part + '.enable');
    await tell('Emulation.setDeviceMetricsOverride', {width, height: 850, deviceScaleFactor: 1, mobile: false});
    if (android) await tell('Emulation.setUserAgentOverride', {userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
      userAgentMetadata: {platform: 'Android', platformVersion: '10', architecture: '', model: 'K', mobile: true}});
    // Runs a function in the page. $ finds an element by id there.
    const run = async (work, ...args) => {
      const {result, exceptionDetails} = await tell('Runtime.evaluate', {awaitPromise: true, returnByValue: true, userGesture: true,
        expression: `{const $=id=>document.getElementById(id);(${work})(...${JSON.stringify(args)})}`});
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
      return result.value;
    };
    const page = {
      context: browserContextId,
      run, problems,
      open: async to => {await tell('Page.navigate', {url: to}); await until(() => run(() => document.readyState === 'complete' && location.href !== 'about:blank'), 'the page')},
      text: id => run(id => $(id).innerText, id),
      click: id => run(id => {if ($(id).disabled) throw new Error(id + ' is disabled'); $(id).click()}, id),
      // Types a value the way a person would: the page hears about it.
      type: (id, value) => run((id, value) => {$(id).focus(); $(id).value = value; $(id).dispatchEvent(new Event('input', {bubbles: true}))}, id, String(value)),
      offline: offline => tell('Network.emulateNetworkConditions', {offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1}),
      // Waits for a popup window of this device, and returns a function that runs code in it.
      popup: async address => {
        const {targetId} = await until(async () => (await send('Target.getTargets')).targetInfos.find(t => t.browserContextId === browserContextId && t.url.includes(address)), 'the popup');
        const {sessionId} = await send('Target.attachToTarget', {targetId, flatten: true});
        return async expression => {
          const {result, exceptionDetails} = await send('Runtime.evaluate', {expression, returnByValue: true}, sessionId);
          if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
          return result.value;
        };
      },
      picture: async () => Buffer.from((await tell('Page.captureScreenshot', {format: 'png'})).data, 'base64'),
      chooseFile: async (id, file) => {
        const {root} = await tell('DOM.getDocument');
        const {nodeId} = await tell('DOM.querySelector', {nodeId: root.nodeId, selector: '#' + id});
        await tell('DOM.setFileInputFiles', {nodeId, files: [file]});
      },
    };
    await page.open(url);
    return page;
  }
  return {device, downloads, async close() {
    const ended = new Promise(done => edge.once('exit', done));
    await send('Browser.close').catch(() => {});
    await ended;
    try {rmSync(folder, {recursive: true, force: true, maxRetries: 10, retryDelay: 200})} catch {} // Only a temporary folder.
  }};
}
