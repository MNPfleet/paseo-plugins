/**
 * Static, self-contained document for HtmlFrame.
 *
 * Safety contract (do not weaken):
 *  - No secrets, no env values and no runtime interpolation are passed into `html`.
 *  - No storage, cookies, popups, forms, downloads, navigation or network calls.
 *  - All CSS and JS are inline; CSP allowlists are empty, so no resource can load.
 *  - Outbound messages are on a narrow allowlist and size checked before posting.
 *  - This page only inserts text into a composer. It never sends a prompt.
 */

const ITEM_IDS = ["scope", "tests", "docs", "review"] as const;

export type FrameItemId = (typeof ITEM_IDS)[number];

export const FRAME_ITEM_IDS: readonly FrameItemId[] = ITEM_IDS;

/**
 * A fragment; Paseo prepends the doctype, CSP, viewport and bootstrap script.
 * `document.documentElement.dataset.paseoPlatform` is set by Paseo to
 * "ios", "android" or "web" and is reported in every message.
 */
export const FRAME_HTML = `<style>
  :root { color-scheme: light dark; }
  body {
    font-family: system-ui, -apple-system, sans-serif;
    font-size: 13px;
    line-height: 1.4;
    margin: 8px 10px 10px;
    background: Canvas;
    color: CanvasText;
  }
  .head { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
  .title { font-weight: 600; }
  .tag {
    font-size: 11px; padding: 1px 6px; border-radius: 6px;
    border: 1px solid GrayText; color: CanvasText;
  }
  .hint { opacity: 0.75; margin-bottom: 6px; }
  .row { display: flex; align-items: center; gap: 6px; margin: 3px 0; }
  .row input[type="checkbox"] { margin: 0; }
  .note {
    box-sizing: border-box; width: 100%; margin: 6px 0 8px;
    padding: 5px 7px; font: inherit;
    background: Canvas; color: CanvasText;
    border: 1px solid GrayText; border-radius: 5px;
  }
  .actions { display: flex; flex-wrap: wrap; gap: 6px; }
  button {
    font: inherit; padding: 4px 9px; border-radius: 5px;
    border: 1px solid GrayText; background: Canvas; color: CanvasText;
    cursor: pointer;
  }
  button:focus-visible { outline: 2px solid Highlight; outline-offset: 1px; }
  .status { margin-top: 7px; min-height: 1.4em; font-size: 12px; opacity: 0.85; }
</style>
<div class="head">
  <span class="title">Structured input</span>
  <span class="tag" id="platform">platform: unknown</span>
</div>
<div class="hint">Check the items that are done, then insert the summary into the chat composer. You still press Send yourself.</div>
<div class="row"><input type="checkbox" data-item="scope" data-label="Scope confirmed with the user" id="i-scope"><label for="i-scope">Scope confirmed with the user</label></div>
<div class="row"><input type="checkbox" data-item="tests" data-label="Tests added and passing" id="i-tests"><label for="i-tests">Tests added and passing</label></div>
<div class="row"><input type="checkbox" data-item="docs" data-label="Docs updated" id="i-docs"><label for="i-docs">Docs updated</label></div>
<div class="row"><input type="checkbox" data-item="review" data-label="Ready for human review" id="i-review"><label for="i-review">Ready for human review</label></div>
<input class="note" id="note" type="text" maxlength="2000" placeholder="Optional note (max 2000 chars)">
<div class="actions">
  <button type="button" id="submit">Insert into composer</button>
  <button type="button" id="ping">Round-trip ping</button>
  <button type="button" id="cancel">Close frame</button>
</div>
<div class="status" id="status">Waiting for the bridge...</div>
<script>
(function () {
  var platform = document.documentElement.dataset.paseoPlatform || 'unknown';
  var platformEl = document.getElementById('platform');
  var statusEl = document.getElementById('status');
  var counter = 0;
  platformEl.textContent = 'platform: ' + platform;

  function setStatus(text) {
    statusEl.textContent = String(text).replace(/[\\u0000-\\u001f\\u007f]/g, ' ').slice(0, 200);
  }

  function nextId(prefix) {
    counter += 1;
    return prefix + '-' + Date.now().toString(36) + '-' + counter.toString(36);
  }

  // Only these three shapes may leave the frame. No free-form posting.
  var OUTBOUND = { 'frame.ready': 1, 'frame.ping': 1, 'checklist.submit': 1, 'frame.cancel': 1 };

  function post(value) {
    if (!value || typeof value !== 'object' || !OUTBOUND[value.type]) {
      setStatus('blocked: message type not allowed');
      return;
    }
    var text = JSON.stringify(value);
    if (!text || text.length > 4194304) {
      setStatus('blocked: message too large');
      return;
    }
    window.parent.postMessage(value, '*');
  }

  window.addEventListener('message', function (event) {
    var msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'bridge.ack') {
      setStatus('ack ' + msg.messageId);
    } else if (msg.type === 'bridge.injected') {
      setStatus('inserted ' + msg.itemCount + ' items - press Send in the composer');
    } else if (msg.type === 'bridge.pong') {
      setStatus('pong ' + msg.messageId + ' (' + platform + ')');
    } else if (msg.type === 'bridge.error') {
      setStatus((msg.code || 'error') + ': ' + (msg.message || 'failed'));
    }
  });

  document.getElementById('submit').addEventListener('click', function () {
    var items = [];
    var boxes = document.querySelectorAll('input[data-item]');
    for (var i = 0; i < boxes.length; i += 1) {
      items.push({
        id: boxes[i].getAttribute('data-item'),
        label: boxes[i].getAttribute('data-label'),
        checked: boxes[i].checked === true
      });
    }
    post({
      type: 'checklist.submit',
      messageId: nextId('submit'),
      platform: platform,
      items: items,
      note: document.getElementById('note').value
    });
  });

  document.getElementById('ping').addEventListener('click', function () {
    post({ type: 'frame.ping', messageId: nextId('ping') });
  });

  document.getElementById('cancel').addEventListener('click', function () {
    post({ type: 'frame.cancel', messageId: nextId('cancel') });
  });

  // Announce first: the host may not have registered its listener yet.
  post({ type: 'frame.ready', messageId: nextId('ready'), platform: platform });
})();
</script>`;
