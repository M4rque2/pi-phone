export const DEFAULT_IMAGE_LIMITS = {
    maxWidth: 2000,
    maxHeight: 2000,
    maxBytes: 4_718_592,
    jpegQuality: 80,
};
/** 读取当前模型的图片缩放限制；没有这段元数据时退回 pi 的默认值。 */
export function limitsForModel(model) {
    const resize = model?.inputLimits?.images?.resize;
    return {
        maxWidth: resize?.maxWidth ?? DEFAULT_IMAGE_LIMITS.maxWidth,
        maxHeight: resize?.maxHeight ?? DEFAULT_IMAGE_LIMITS.maxHeight,
        maxBytes: resize?.maxBytes ?? DEFAULT_IMAGE_LIMITS.maxBytes,
        jpegQuality: resize?.jpegQuality ?? DEFAULT_IMAGE_LIMITS.jpegQuality,
    };
}
export function makeView(args) {
    return { ...args };
}
