/**
 * 按记录模板校验结构（§4.3）：key 必须完全一致，对象和数组的层次必须对，value 不校验，任何位置都允许 null。
 * 返回问题列表；空列表表示合格。
 */
export declare function validateShape(template: unknown, value: unknown, where: string): string[];
