function isObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
/**
 * 按记录模板校验结构（§4.3）：key 必须完全一致，对象和数组的层次必须对，value 不校验，任何位置都允许 null。
 * 返回问题列表；空列表表示合格。
 */
export function validateShape(template, value, where) {
    if (value === null)
        return [];
    if (Array.isArray(template)) {
        if (!Array.isArray(value))
            return [`${where} 应该是数组`];
        if (template.length === 0)
            return [];
        return value.flatMap((item, index) => validateShape(template[0], item, `${where}[${index}]`));
    }
    if (isObject(template)) {
        if (!isObject(value))
            return [`${where} 应该是对象`];
        const problems = [];
        for (const key of Object.keys(template)) {
            if (!(key in value))
                problems.push(`${where} 缺少 key "${key}"`);
            else
                problems.push(...validateShape(template[key], value[key], `${where}.${key}`));
        }
        for (const key of Object.keys(value)) {
            if (!(key in template))
                problems.push(`${where} 多了 key "${key}"`);
        }
        return problems;
    }
    if (isObject(value) || Array.isArray(value))
        return [`${where} 应该是单个值，不是对象或数组`];
    return [];
}
