// Read the exact bytes passed to MediaPipe and report progress as they arrive.
export async function readHandModel(response, progress) {
    if (!response.ok) throw new Error(`Model request failed (HTTP ${response.status}).`);
    const length = Number(response.headers.get('content-length'));
    const encoded = response.headers.get('content-encoding');
    const total = (!encoded || encoded === 'identity') && Number.isSafeInteger(length) && length > 0 ? length : 0;
    let received = 0;
    progress(0, total);
    const stream = response.body?.pipeThrough(new TransformStream({
        transform(chunk, controller) {
            received += chunk.byteLength;
            progress(received, total);
            controller.enqueue(chunk);
        }
    }));
    const bytes = new Uint8Array(await (stream ? new Response(stream) : response).arrayBuffer());
    if (!bytes.length || (total && bytes.length !== total)) throw new Error('Incomplete hand model download.');
    return bytes;
}
