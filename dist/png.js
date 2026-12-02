import zlib from "node:zlib";
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function paeth(a, b, c) {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}
/** 解码 PNG。只支持 `screencap -p` 会产出的格式：8 位 RGB / RGBA、非隔行。 */
export function decodePng(png) {
    if (!png.subarray(0, 8).equals(SIGNATURE))
        throw new Error("不是 PNG 数据");
    let width = 0;
    let height = 0;
    let channels = 4;
    const idat = [];
    for (let offset = 8; offset < png.length;) {
        const length = png.readUInt32BE(offset);
        const type = png.toString("latin1", offset + 4, offset + 8);
        const body = png.subarray(offset + 8, offset + 8 + length);
        if (type === "IHDR") {
            width = body.readUInt32BE(0);
            height = body.readUInt32BE(4);
            const depth = body[8];
            const color = body[9];
            const interlace = body[12];
            if (depth !== 8 || (color !== 2 && color !== 6) || interlace !== 0) {
                throw new Error(`不支持的 PNG 格式：位深 ${depth}，颜色类型 ${color}，隔行 ${interlace}`);
            }
            channels = color === 6 ? 4 : 3;
        }
        else if (type === "IDAT") {
            idat.push(body);
        }
        else if (type === "IEND") {
            break;
        }
        offset += 12 + length;
    }
    const raw = zlib.inflateSync(Buffer.concat(idat));
    const stride = width * channels;
    const data = Buffer.allocUnsafe(stride * height);
    for (let y = 0; y < height; y++) {
        const filter = raw[y * (stride + 1)];
        const src = y * (stride + 1) + 1;
        const dst = y * stride;
        const up = dst - stride;
        for (let x = 0; x < stride; x++) {
            const a = x >= channels ? data[dst + x - channels] : 0;
            const b = y > 0 ? data[up + x] : 0;
            const c = x >= channels && y > 0 ? data[up + x - channels] : 0;
            const value = raw[src + x];
            let out;
            switch (filter) {
                case 0:
                    out = value;
                    break;
                case 1:
                    out = value + a;
                    break;
                case 2:
                    out = value + b;
                    break;
                case 3:
                    out = value + ((a + b) >> 1);
                    break;
                case 4:
                    out = value + paeth(a, b, c);
                    break;
                default: throw new Error(`PNG 第 ${y} 行的滤波类型 ${filter} 无效`);
            }
            data[dst + x] = out & 0xff;
        }
    }
    return { width, height, channels, data };
}
/** 按整数除数缩小成 RGB：每个输出像素是原图 divisor × divisor 个像素的平均。 */
export function downscale(image, divisor) {
    const width = Math.floor(image.width / divisor);
    const height = Math.floor(image.height / divisor);
    const data = Buffer.allocUnsafe(width * height * 3);
    const { channels } = image;
    const srcStride = image.width * channels;
    const area = divisor * divisor;
    const half = area >> 1;
    let dst = 0;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            let r = 0;
            let g = 0;
            let b = 0;
            for (let dy = 0; dy < divisor; dy++) {
                let src = (y * divisor + dy) * srcStride + x * divisor * channels;
                for (let dx = 0; dx < divisor; dx++) {
                    r += image.data[src];
                    g += image.data[src + 1];
                    b += image.data[src + 2];
                    src += channels;
                }
            }
            data[dst++] = (r + half) / area;
            data[dst++] = (g + half) / area;
            data[dst++] = (b + half) / area;
        }
    }
    return { width, height, channels: 3, data };
}
function chunk(type, body) {
    const head = Buffer.allocUnsafe(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, "latin1");
    const crc = Buffer.allocUnsafe(4);
    crc.writeUInt32BE(zlib.crc32(body, zlib.crc32(head.subarray(4))), 0);
    return Buffer.concat([head, body, crc]);
}
/** 编码成 PNG。每行在五种滤波里挑绝对值之和最小的那种。 */
export function encodePng(image) {
    const { width, height, channels, data } = image;
    const stride = width * channels;
    const raw = Buffer.allocUnsafe((stride + 1) * height);
    const candidates = [0, 1, 2, 3, 4].map(() => Buffer.allocUnsafe(stride));
    for (let y = 0; y < height; y++) {
        const row = y * stride;
        const sums = [0, 0, 0, 0, 0];
        for (let x = 0; x < stride; x++) {
            const value = data[row + x];
            const a = x >= channels ? data[row + x - channels] : 0;
            const b = y > 0 ? data[row - stride + x] : 0;
            const c = x >= channels && y > 0 ? data[row - stride + x - channels] : 0;
            const outs = [value, value - a, value - b, value - ((a + b) >> 1), value - paeth(a, b, c)];
            for (let f = 0; f < 5; f++) {
                const out = outs[f] & 0xff;
                candidates[f][x] = out;
                sums[f] += out < 128 ? out : 256 - out;
            }
        }
        let best = 0;
        for (let f = 1; f < 5; f++)
            if (sums[f] < sums[best])
                best = f;
        raw[y * (stride + 1)] = best;
        candidates[best].copy(raw, y * (stride + 1) + 1);
    }
    const header = Buffer.allocUnsafe(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header[8] = 8;
    header[9] = channels === 4 ? 6 : 2;
    header[10] = 0;
    header[11] = 0;
    header[12] = 0;
    return Buffer.concat([SIGNATURE, chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
/** 两张同尺寸 RGB 图之间发生变化的像素比例（0..1）。尺寸不同时返回 null。 */
export function changeRatio(before, after) {
    if (before.width !== after.width || before.height !== after.height)
        return null;
    const total = after.width * after.height;
    let changed = 0;
    for (let i = 0; i < total * 3; i += 3) {
        const diff = Math.abs(before.data[i] - after.data[i]) +
            Math.abs(before.data[i + 1] - after.data[i + 1]) +
            Math.abs(before.data[i + 2] - after.data[i + 2]);
        if (diff > 30)
            changed++;
    }
    return Math.round((changed / total) * 1000) / 1000;
}
