// 项目导入/导出：JSON（仅几何+羽化）与 ZIP（JSON + images/ 图片字节）。
// 用 JSZip；恢复稳定：ZIP 内每 tile 图片存 images/<id>.png，JSON 记 imagePath 引用。

import JSZip from "jszip";
import type { Project } from "../core/types";
import { serializeProject, deserializeProject, type SerializedProject } from "../core/project";

export const PROJECT_JSON_NAME = "map-stitch-project.json";

/** 仅导出 JSON（几何 + 羽化 + 状态，不含图像字节）。 */
export function projectToJsonBlob(project: Project): Blob {
  const obj = serializeProject(project);
  return new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
}

/** tile id → ZIP 内安全文件名（"0,0" → "0_0.png"，负号/逗号转安全字符）。 */
function safeImageName(id: string): string {
  return `images/${id.replace(/[^a-zA-Z0-9._-]/g, "_")}.png`;
}

/** 导出 ZIP：map-stitch-project.json + images/<safe>.png。blobs: tile id → 图片 Blob。 */
export async function projectToZipBlob(project: Project, blobs: Map<string, Blob>): Promise<Blob> {
  const zip = new JSZip();
  const pathFor = (t: { id: string; imageUrl?: string }) => (blobs.has(t.id) ? safeImageName(t.id) : undefined);
  const obj = serializeProject(project, pathFor);
  zip.file(PROJECT_JSON_NAME, JSON.stringify(obj, null, 2));
  for (const [id, blob] of blobs) zip.file(safeImageName(id), blob);
  return zip.generateAsync({ type: "blob" });
}

/**
 * 从 ZIP 恢复：解析 JSON + 把每 tile 的 imagePath 图片读出为 object URL。
 * 返回 { project, blobs }（project.tiles.imageUrl 已指向 object URL）。
 */
export async function projectFromZipBlob(zipBlob: Blob): Promise<{ project: Project; blobs: Map<string, Blob> }> {
  const zip = await JSZip.loadAsync(zipBlob);
  const jsonEntry = zip.file(PROJECT_JSON_NAME);
  if (!jsonEntry) throw new Error(`ZIP 缺少 ${PROJECT_JSON_NAME}`);
  const obj = JSON.parse(await jsonEntry.async("string")) as SerializedProject;
  const blobs = new Map<string, Blob>();
  const urls = new Map<string, string>();
  for (const t of obj.tiles || []) {
    if (!t.imagePath) continue;
    const entry = zip.file(t.imagePath);
    if (!entry) continue;
    const blob = await entry.async("blob");
    blobs.set(t.id, blob);
    urls.set(t.id, URL.createObjectURL(blob));
  }
  const project = deserializeProject(obj, (t) => urls.get(t.id));
  return { project, blobs };
}

/** 从 JSON（无图）恢复：几何 + 羽化，tile 均为 empty（无图）。 */
export function projectFromJson(text: string): Project {
  const obj = JSON.parse(text) as SerializedProject;
  return deserializeProject(obj);
}
