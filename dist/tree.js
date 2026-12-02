const FLAGS = ["clickable", "long-clickable", "scrollable", "checkable", "checked", "selected", "focused", "password"];
function parse(xml) {
    const root = { attrs: {}, children: [] };
    const stack = [root];
    for (const tag of xml.matchAll(/<node\b([^>]*?)(\/?)>|<\/node>/g)) {
        if (tag[1] === undefined) {
            stack.pop();
            continue;
        }
        const node = { attrs: {}, children: [] };
        for (const attr of tag[1].matchAll(/([\w-]+)="([^"]*)"/g))
            node.attrs[attr[1]] = attr[2];
        stack.at(-1).children.push(node);
        if (!tag[2])
            stack.push(node);
    }
    return root;
}
function informative(node) {
    const a = node.attrs;
    return Boolean(a.text || a["content-desc"] || a["resource-id"]) || FLAGS.slice(0, 4).some((f) => a[f] === "true");
}
/** 去掉不带信息的节点，子节点上提一层。 */
function prune(node) {
    const children = node.children.flatMap(prune);
    return informative(node) ? [{ attrs: node.attrs, children }] : children;
}
/**
 * 把 `uiautomator dump` 的原始 XML 压缩成多行、带缩进的文本：只留有文字、描述、resource-id 或可交互的节点，
 * 区域坐标换算成 0..1000。width / height 是手机屏幕的像素尺寸。
 */
export function compressUiTree(xml, width, height, header) {
    let count = 0;
    const lines = [`<!-- ${header} -->`];
    const scale = (value, size) => Math.round((Number(value) / size) * 1000);
    const emit = (node, depth) => {
        count++;
        const a = node.attrs;
        const parts = [`class="${(a.class ?? "").split(".").at(-1)}"`];
        if (a.text)
            parts.push(`text="${a.text}"`);
        if (a["content-desc"])
            parts.push(`desc="${a["content-desc"]}"`);
        if (a["resource-id"])
            parts.push(`id="${a["resource-id"].split(":id/").at(-1)}"`);
        for (const flag of FLAGS)
            if (a[flag] === "true")
                parts.push(`${flag}="true"`);
        const b = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(a.bounds ?? "");
        if (b)
            parts.push(`bounds="[${scale(b[1], width)},${scale(b[2], height)}][${scale(b[3], width)},${scale(b[4], height)}]"`);
        const indent = "  ".repeat(depth);
        if (node.children.length === 0) {
            lines.push(`${indent}<node ${parts.join(" ")}/>`);
            return;
        }
        lines.push(`${indent}<node ${parts.join(" ")}>`);
        for (const child of node.children)
            emit(child, depth + 1);
        lines.push(`${indent}</node>`);
    };
    for (const node of prune(parse(xml)))
        emit(node, 0);
    return { text: `${lines.join("\n")}\n`, nodes: count };
}
