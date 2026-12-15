import type { ObservationView, Size, Space, SpaceSource } from "./coordinate.js";

/** 与 pi 的 image-resize-core 默认值一致（2000×2000、4.5 MiB base64、JPEG 质量 80）。 */
export interface ImageResizeLimits {
  maxWidth: number;
  maxHeight: number;
  maxBytes: number;
  jpegQuality: number;
}

export const DEFAULT_IMAGE_LIMITS: ImageResizeLimits = {
  maxWidth: 2000,
  maxHeight: 2000,
  maxBytes: 4_718_592,
  jpegQuality: 80,
};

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
export function limitsForModel(model: ModelLike | undefined): ImageResizeLimits {
  const resize = model?.inputLimits?.images?.resize;
  return {
    maxWidth: resize?.maxWidth ?? DEFAULT_IMAGE_LIMITS.maxWidth,
    maxHeight: resize?.maxHeight ?? DEFAULT_IMAGE_LIMITS.maxHeight,
    maxBytes: resize?.maxBytes ?? DEFAULT_IMAGE_LIMITS.maxBytes,
    jpegQuality: resize?.jpegQuality ?? DEFAULT_IMAGE_LIMITS.jpegQuality,
  };
}

export function makeView(args: {
  id: string;
  model: string;
  space: Space;
  spaceSource: SpaceSource;
  device: Size;
  frame: Size;
}): ObservationView {
  return { ...args };
}
