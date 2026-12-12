import {
    modelUrlPrefix, getModel, MODULES, DTYPE_SUFFIX, onnxPath,
    REQUIRED_CONFIG_FILES, OPTIONAL_CONFIG_FILES, LIQUID_16_ID, LIQUID_16_GRAPH_NAMES,
} from './modelCatalog.js?v=3';

async function existing(read) {
    try { return await read(); }
    catch (error) {
        if (error.name === 'NotFoundError') return null;
        throw error;
    }
}

// A library folder contains publisher/repository directories. A folder named
// after a repository can also be selected directly to use existing HF files.
async function modelDirectory(root, modelId, create) {
    const [publisher, repository] = modelId.split('/');
    if (root.name === repository) return root;
    const owner = await existing(() => root.getDirectoryHandle(publisher, { create }));
    return owner && existing(() => owner.getDirectoryHandle(repository, { create }));
}

async function target(root, modelId, url, runtime, create = false) {
    const prefix = `${modelUrlPrefix(modelId)}resolve/main/`;
    let directory;
    let segments;
    if (url === runtime.url) {
        directory = await existing(() => root.getDirectoryHandle('_runtime', { create }));
        segments = [runtime.path];
    } else if (url.startsWith(prefix)) {
        segments = url.slice(prefix.length).split('/');
        if (!segments.every(segment => /^[\w.-]+$/.test(segment) && segment !== '.' && segment !== '..')) return null;
        directory = await modelDirectory(root, modelId, create);
    } else {
        return null;
    }
    const name = segments.pop();
    for (const segment of segments) {
        if (!directory) return null;
        const parent = directory;
        directory = await existing(() => parent.getDirectoryHandle(segment, { create }));
    }
    return directory && existing(() => directory.getFileHandle(name, { create }));
}

export async function readModelFolder(root, modelId, url, runtime) {
    const file = await target(root, modelId, url, runtime);
    return file && existing(() => file.getFile());
}

export async function writeModelFolder(root, modelId, url, runtime, response, signal) {
    signal.throwIfAborted();
    const handle = await target(root, modelId, url, runtime, true);
    if (!handle) throw new Error('Invalid local model file path');
    const writer = await handle.createWritable();
    // The browser commits the new file only when the stream closes successfully.
    await response.body.pipeTo(writer, { signal });
}

async function visitModelFiles(root, modelId, visit) {
    if (!root) return;
    const directory = await modelDirectory(root, modelId, false);
    if (!directory) return;
    const configs = new Set([...REQUIRED_CONFIG_FILES, ...OPTIONAL_CONFIG_FILES]);
    const modules = getModel(modelId)?.family === 'gemma4' ? [...MODULES, 'audio_encoder'] : MODULES;
    const graphs = new Set(modules.flatMap(module => {
        const graph = modelId === LIQUID_16_ID ? LIQUID_16_GRAPH_NAMES[module] ?? module : module;
        return Object.keys(DTYPE_SUFFIX).map(dtype => onnxPath(graph, dtype));
    }));
    const onnx = await existing(() => directory.getDirectoryHandle('onnx'));
    for (const parent of [directory, onnx].filter(Boolean)) {
        const names = [];
        for await (const entry of parent.values()) {
            if (entry.kind !== 'file') continue;
            const path = parent === directory ? entry.name : `onnx/${entry.name}`;
            const recognized = parent === directory ? configs.has(path) : graphs.has(path.replace(/_data(?:_\d+)?$/, ''));
            if (recognized) names.push({ entry, path });
        }
        for (const { entry, path } of names) await visit(parent, entry, path);
    }
}

export async function listModelFolder(root, modelId) {
    const files = new Map();
    await visitModelFiles(root, modelId, async (_parent, entry, path) => {
        const file = await existing(() => entry.getFile());
        if (file?.size) files.set(path, file.size);
    });
    return files;
}

export async function removeModelFolderFiles(root, modelId) {
    await visitModelFiles(root, modelId, (parent, entry) => existing(() => parent.removeEntry(entry.name)));
}
