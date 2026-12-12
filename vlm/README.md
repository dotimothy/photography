# AI Inspector integration guide

Use the Inspector to answer questions about a photo with a local browser model, an OpenAI-compatible endpoint, or Ollama. The Inspector UI streams Markdown replies and renders inline and display LaTeX.

## Add the Inspector to a page

Use the page integration in [photo-tools.js](../assets/js/photo-tools.js) if you want the full Inspector UI. Import it from a module script and call `openInspector(container, image)` from a button. Pass the active `HTMLImageElement` and a container inside the photo viewer so the panel participates in the viewer's layout.

This example assumes the host HTML file is at the repository root. Adjust the relative import for a nested page.

```html
<script type="module">
  import { openInspector } from './assets/js/photo-tools.js';

  document.querySelector('#inspect-photo').addEventListener('click', async () => {
    await openInspector(
      document.querySelector('#photo-viewer'),
      document.querySelector('#active-photo'),
    );
  });
</script>
```

For a viewer that changes photos without closing, dispatch the following events on `window`. The integration updates the Inspector's image and closes the panel when the viewer closes.

```js
window.dispatchEvent(new CustomEvent('gallery-image-changed', {
  detail: { src: image.currentSrc || image.src, name: image.alt },
}));
window.dispatchEvent(new CustomEvent('gallery-viewer', {
  detail: { open: false },
}));
```

The adapter owns initialization and reads the site's saved AI settings. Use one Inspector per document. The existing gallery viewer is the reference for wiring a photo viewer into this adapter. The portfolio landing page initializes [GalleryVLMOverlay.js](./GalleryVLMOverlay.js) directly because it owns the site-wide panel.

## Use the model without the Inspector UI

Import [VLMManager.js](./VLMManager.js) when you need streaming responses in your own UI. Use the same module URL as the existing integration if the page also includes the Inspector. The manager exposes the shared model store as `window.VLM_MODELS`.

```js
import { VLMManager } from './vlm/VLMManager.js';

const manager = VLMManager.getInstance();
const models = window.VLM_MODELS;
const modelId = 'HuggingFaceTB/SmolVLM-256M-Instruct';

async function askPhoto(image, text, render, signal) {
  if (await models.status(modelId) !== 'downloaded') {
    render.error('Download a model or load it into memory first.');
    return;
  }
  try {
    if (!await manager.load(modelId)) return;
    manager.query(image.currentSrc || image.src, text, [], {
      signal,
      onToken: chunk => render.append(chunk),
      onDone: (reply, tokenCount, avgTps, stats) => render.done(reply, stats),
      onError: message => render.error(message),
    });
  } catch (error) {
    render.error(error.message);
  }
}
```

Call `askPhoto` from the host's async action handler. Supply rendering callbacks and pass an `AbortController`'s signal so the host can stop the reply. Pass prior `{ role, content }` turns in the third argument for follow-ups. Image URLs should be same-origin, accessible through CORS, or data URLs. Serve local inference from HTTPS or localhost so the page can use workers and the browser's storage and device APIs.

## Model files and load controls

[modelCatalog.js](./modelCatalog.js) defines supported Hugging Face repositories, required assets, and weight variants. [modelStore.js](./modelStore.js) owns transfers and storage. The worker loads the files selected by the store.

| User action | API |
| --- | --- |
| Download into Browser Cache | `await models.download(modelId)` |
| Load a saved model | `await manager.load(modelId)` |
| Download and load for the current tab | `await manager.load(modelId, { memoryOnly: true })` |
| Download or load from the selected folder | `models.download(modelId, { localFolder: true })` or `manager.load(modelId, { localFolder: true })` |
| Copy Browser Cache files to the folder | `models.download(modelId, { localFolder: true, copyFrom: 'cache' })` |
| Copy folder files to Browser Cache | `models.download(modelId, { copyFrom: 'folder' })` |
| Pause or cancel a download or copy | `models.pause(modelId, { localFolder })` or `await models.cancel(modelId, { localFolder })` |
| Cancel model startup | `manager.cancelLoad(modelId)` |
| Delete one model from the selected folder after confirmation | `await models.removeFolder(modelId)` |
| Unload the resident local model | `manager.release()` |
| Choose the next device | `models.setDevicePreference('auto')`, `'gpu'`, or `'cpu'` |

Invoke downloads, copies, and folder access from explicit user actions. A paused transfer retains finished files. Repeat the same download or copy call to resume. Cancelling a paused transfer clears its resume request. Cancel or unload the worker separately from stopping an individual reply.

To connect a local folder on a browser that supports the picker, call `showDirectoryPicker({ mode: 'readwrite' })` directly from a click handler and pass the returned directory handle to `models.setFolder(handle)`. Reconnect the folder after a page reload. Downloads write under `<publisher>/<repository>/` and keep the shared runtime under `_runtime/`. A directory named after a model repository can also be selected directly if it already contains that model's files. Copies keep the source files. Copies into Browser Cache use the browser quota check. Local Folder deletion targets recognized model files, including partial weights, and keeps the shared runtime and other files.

**Auto** prefers WebGPU and can fall back to compatible cached CPU weights. **GPU** requires a working WebGPU adapter. **CPU** selects the WASM plan. Device changes apply to the next transfer or load. Unload an active model before switching its device. GPU and CPU plans can require different weights.

## Connect progress and errors

- Listen for `vlm-model-state` on `window`. Use `event.detail.modelId` to route updates to a card. Transfer events carry `loaded`, `total`, and `bytesPerSecond`, with `localFolder` or `copying` when applicable. Terminal events can include `paused`, `cancelled`, `message`, and `diagnostics`.
- Use `models.inspectAll()` for Browser Cache rows and `models.inspectFolder()` for folder rows. Inspect results distinguish complete and partial files for the chosen device.
- Subscribe to manager `stats`, `progress`, `ready`, `release`, `load-cancelled`, and `error` events. The `stats` snapshot reports the loaded model, its device, and the last inference metrics.
- Render errors from the model store or manager. Storage diagnostics can include the failing file, bytes transferred, the browser-reported quota, and the underlying exception. Worker errors include the model, selected device, and last stage reported.

For remote inference, use `manager.setApiMode(endpoint, key, model)` or `manager.setOllamaMode(endpoint, model, think)`. Those backends receive the image and prompt, so configure the endpoint and credentials for the deployment. The local worker keeps inference in the browser.

Run the module tests from the repository root with `node --test vlm/*.test.mjs`.
