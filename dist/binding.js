import path from "node:path";
import { readJsonIfExists, writeJsonAtomic } from "./json.js";
export function instanceFile(instanceDir) {
    return path.join(instanceDir, "instance.json");
}
export function loadInstance(instanceDir) {
    return readJsonIfExists(instanceFile(instanceDir));
}
export function newInstance(launch) {
    return {
        version: 1,
        task: launch.task,
        session_id: launch.sessionId,
        session_file: launch.sessionFile,
        started_at: new Date().toISOString(),
        ended_at: null,
        phone: null,
        bindings: [],
        processes: [],
        needs_operator: false,
    };
}
export function saveInstance(instanceDir, record) {
    writeJsonAtomic(instanceFile(instanceDir), record);
}
