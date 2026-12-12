// ONNX stores external weight paths in ModelProto.graph.initializer.external_data.
// Translate the location in the small graph only. All other protobuf fields,
// including fields unknown to this adapter, are copied byte for byte.
const LOCATION_FIELDS = [7, 5, 13, 2];

function readVarint(bytes, offset) {
    let value = 0;
    let scale = 1;
    for (let end = offset; end < bytes.length && end < offset + 10; end++) {
        const byte = bytes[end];
        value += (byte & 127) * scale;
        if (byte < 128) return [value, end + 1];
        scale *= 128;
    }
    throw new Error('Invalid ONNX protobuf varint');
}

function lengthPrefix(length) {
    const bytes = [];
    while (length > 127) {
        bytes.push((length % 128) | 128);
        length = Math.floor(length / 128);
    }
    bytes.push(length);
    return Uint8Array.from(bytes);
}

function rewrite(bytes, fields, from, to) {
    if (fields.length === 0) {
        return bytes.length === from.length && bytes.every((byte, i) => byte === from[i]) ? to : bytes;
    }
    const chunks = [];
    let copied = 0;
    for (let offset = 0; offset < bytes.length;) {
        const [tag, start] = readVarint(bytes, offset);
        switch (tag % 8) {
            case 0: [, offset] = readVarint(bytes, start); break;
            case 1: offset = start + 8; break;
            case 2: {
                const [length, payload] = readVarint(bytes, start);
                offset = payload + length;
                if (offset > bytes.length) throw new Error('Truncated ONNX protobuf field');
                if (Math.floor(tag / 8) !== fields[0]) break;
                const original = bytes.subarray(payload, offset);
                const updated = rewrite(original, fields.slice(1), from, to);
                if (updated === original) break;
                chunks.push(bytes.subarray(copied, start), lengthPrefix(updated.length), updated);
                copied = offset;
                break;
            }
            case 5: offset = start + 4; break;
            default: throw new Error('Unsupported ONNX protobuf field');
        }
        if (offset > bytes.length) throw new Error('Truncated ONNX protobuf field');
    }
    if (!chunks.length) return bytes;
    chunks.push(bytes.subarray(copied));
    const result = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
    let offset = 0;
    for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.length;
    }
    return result;
}

export function renameONNXExternalData(graph, originalName, canonicalName) {
    const encoder = new TextEncoder();
    const bytes = new Uint8Array(graph);
    const adapted = rewrite(bytes, LOCATION_FIELDS, encoder.encode(originalName), encoder.encode(canonicalName));
    if (adapted === bytes) throw new Error(`External weights not referenced by the ONNX graph: ${originalName}`);
    return adapted;
}
