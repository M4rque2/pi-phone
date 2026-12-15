import type { ObservationView, Size, Space, SpaceSource } from "./coordinate.js";
/** 与 pi 的 image-resize-core 默认值一致（2000×2000、4.5 MiB base64、JPEG 质量 80）。 */
export interface ImageResizeLimits {
    maxWidth: number;
    maxHeight: number;
    maxBytes: number;
    jpegQuality: number;
}
export declare const DEFAULT_IMAGE_LIMITS: ImageResizeLimits;
interface ResizeLike {
    maxWidth?: number;
    maxHeight?: number;
    maxBytes?: number;
    jpegQuality?: number;
}
interface ModelLike {
    inputLimits?: {
        images?: {
            resize?: ResizeLike;
        };
    };
}
/** 读取当前模型的图片缩放限制；没有这段元数据时退回 pi 的默认值。 */
export declare function limitsForModel(model: ModelLike | undefined): ImageResizeLimits;
export declare function makeView(args: {
    id: string;
    model: string;
    space: Space;
    spaceSource: SpaceSource;
    device: Size;
    frame: Size;
}): ObservationView;
export {};
