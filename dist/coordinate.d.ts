/**
 * 模型坐标空间与视图映射。这个模块不依赖 pi 或 adb，只做纯计算，供 extension 和单元测试使用。
 */
export type Space = "image_px" | "norm1000";
export type SpaceSource = "config" | "builtin" | "fallback";
export interface Size {
    width: number;
    height: number;
}
/** 模型看到的一个 observation：device 是设备像素，frame 是模型实际收到的图。 */
export interface ObservationView {
    id: string;
    model: string;
    space: Space;
    spaceSource: SpaceSource;
    device: Size;
    frame: Size;
}
export interface SpaceResolution {
    space: Space;
    source: SpaceSource;
    vendor: string | null;
    /** 是否由内置模型家族表或配置明确标定；false 表示“未标定”兜底。 */
    calibrated: boolean;
}
/** 校验并读取 phone.config.json 的 coordinate_space 覆盖表。非法值直接抛错。 */
export declare function parseSpaceOverrides(value: unknown): Record<string, Space>;
/**
 * 解析模型坐标空间。优先级：模型 id 精确覆盖 > `*` 覆盖 > 内置模型家族表 > norm1000 兜底。
 */
export declare function resolveSpace(modelId: string | null | undefined, overrides?: Readonly<Record<string, Space>>): SpaceResolution;
export type PointValidation = {
    ok: true;
    value: [number, number];
} | {
    ok: false;
    reason: string;
};
/** 按当前空间校验一个模型坐标点。只检查整数和范围，不做单位猜测或吸附。 */
export declare function validatePoint(value: unknown, space: Space, frame: Size): PointValidation;
/** 模型坐标 → 设备像素。输入应已通过 validatePoint。 */
export declare function mapPointToDevice(point: readonly [number, number], space: Space, device: Size, frame: Size): [number, number];
/**
 * 把设备坐标轴上的区间 [l, r) 换算成模型空间的 bounds 区间。
 * 取动作像素映射的逆像：区间内的模型坐标映射到设备后都落在 [l, r)。
 */
export declare function boundsToView(l: number, r: number, space: Space, deviceSize: number, frameSize: number): [number, number];
/** 把设备像素的矩形 bounds 换算成模型空间 bounds（四条边分别走 boundsToView）。 */
export declare function deviceBoundsToView(bounds: readonly [number, number, number, number], space: Space, device: Size, frame: Size): [number, number, number, number];
