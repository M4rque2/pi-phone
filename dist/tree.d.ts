/**
 * 把 `uiautomator dump` 的原始 XML 压缩成多行、带缩进的文本：只留有文字、描述、resource-id 或可交互的节点。
 * 区域坐标保留设备像素；模型空间的换算由 extension 做。
 */
export declare function compressUiTree(xml: string, header: string): {
    text: string;
    nodes: number;
};
