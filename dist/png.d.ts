/** 解码后的图：8 位、每像素 channels 个字节（3 = RGB，4 = RGBA），逐行排列。 */
export interface Raster {
    width: number;
    height: number;
    channels: 3 | 4;
    data: Buffer;
}
/** 解码 PNG。只支持 `screencap -p` 会产出的格式：8 位 RGB / RGBA、非隔行。 */
export declare function decodePng(png: Buffer): Raster;
/** 按整数除数缩小成 RGB：每个输出像素是原图 divisor × divisor 个像素的平均。 */
export declare function downscale(image: Raster, divisor: number): Raster;
/** 编码成 PNG。每行在五种滤波里挑绝对值之和最小的那种。 */
export declare function encodePng(image: Raster): Buffer;
/** 两张同尺寸 RGB 图之间发生变化的像素比例（0..1）。尺寸不同时返回 null。 */
export declare function changeRatio(before: Raster, after: Raster): number | null;
