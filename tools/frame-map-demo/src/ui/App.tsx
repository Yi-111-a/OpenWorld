import { useCallback, useEffect, useRef, useState } from "react";
import type { Direction, MapTile, Project } from "../core/types";
import {
  createProject, expandInDirection, expandRing, completeTile, clearTileImage,
  setTileFeather, setOverlap, findTile, CENTER_ID,
} from "../core/project";
import { findTemplateNeighbors } from "../core/geometry";
import {
  loadImage, canvasToBlob, templateForTile, stitchCanvas, featheredImageCanvas,
  downloadBlob, type ImageMap,
} from "../render/canvas";
import { projectToJsonBlob, projectToZipBlob, projectFromZipBlob, projectFromJson } from "../render/projectio";
import { isNoFeather } from "../core/feather";

// —— 小工具 ——
function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result as string); r.readAsDataURL(blob); });
}
function dataUrlToBlob(dataUrl: string): Promise<Blob> { return fetch(dataUrl).then((r) => r.blob()); }

const DIRS: Direction[] = ["up", "down", "left", "right"];
const DIR_LABEL: Record<Direction, string> = { up: "↑ 上", down: "↓ 下", left: "← 左", right: "→ 右" };

export function App() {
  const [project, setProject] = useState<Project | null>(null);
  const [unit, setUnit] = useState({ w: 256, h: 256 });
  const [images, setImages] = useState<ImageMap>(new Map());
  const blobsRef = useRef<Map<string, Blob>>(new Map());
  const [selectedId, setSelectedId] = useState<string>(CENTER_ID);
  const [view, setView] = useState({ panX: 0, panY: 0, zoom: 0.5 });
  const [showBorders, setShowBorders] = useState(true);
  const [previewFeather, setPreviewFeather] = useState(true);
  const [featherPreviewUrls, setFeatherPreviewUrls] = useState<Map<string, string>>(new Map());
  const viewportRef = useRef<HTMLDivElement>(null);

  // —— 载入图像到 ImageMap（监听 tiles 里带 imageUrl 但尚未加载的）——
  useEffect(() => {
    if (!project) return;
    let cancelled = false;
    (async () => {
      const next = new Map(images);
      let changed = false;
      for (const t of project.tiles) {
        if (t.imageUrl && !next.has(t.id)) {
          try { next.set(t.id, await loadImage(t.imageUrl)); changed = true; } catch { /* ignore */ }
        }
      }
      if (!cancelled && changed) setImages(next);
    })();
    return () => { cancelled = true; };
  }, [project]); // eslint-disable-line react-hooks/exhaustive-deps

  // —— 羽化预览（memo：仅对有羽化的完成 tile 生成 feathered dataURL）——
  useEffect(() => {
    if (!project || !previewFeather) { setFeatherPreviewUrls(new Map()); return; }
    let cancelled = false;
    (async () => {
      const out = new Map<string, string>();
      for (const t of project.tiles) {
        if (t.id === CENTER_ID || t.status !== "complete" || isNoFeather(t.feather)) continue;
        const img = images.get(t.id);
        if (!img) continue;
        const cv = featheredImageCanvas(img, t.feather, unit.w, unit.h);
        out.set(t.id, await blobToDataUrl(await canvasToBlob(cv)));
      }
      if (!cancelled) setFeatherPreviewUrls(out);
    })();
    return () => { cancelled = true; };
  }, [project, images, previewFeather, unit.w, unit.h]);

  const setTileBlobAndImage = useCallback(async (id: string, blob: Blob) => {
    blobsRef.current.set(id, blob);
    const url = URL.createObjectURL(blob);
    const img = await loadImage(url);
    setImages((prev) => { const n = new Map(prev); n.set(id, img); return n; });
    return url;
  }, []);

  // —— 中心图上传 ——
  const onCenterFile = useCallback(async (file: File) => {
    const url = URL.createObjectURL(file);
    const img = await loadImage(url);
    setUnit({ w: img.naturalWidth, h: img.naturalHeight });
    blobsRef.current = new Map([[CENTER_ID, file]]);
    setImages(new Map([[CENTER_ID, img]]));
    setProject(createProject(url));
    setSelectedId(CENTER_ID);
    // 初始把中心放到视口中央
    requestAnimationFrame(fitToCenter);
  }, []);

  // —— 目标 tile 上传新图 ——
  const onTileFile = useCallback(async (id: string, file: File) => {
    const url = await setTileBlobAndImage(id, file);
    setProject((p) => (p ? completeTile(p, id, url) : p));
  }, [setTileBlobAndImage]);

  const doExpand = useCallback((originId: string, dir: Direction) => {
    setProject((p) => {
      if (!p) return p;
      const { project: np, added } = expandInDirection(p, originId, dir);
      if (added) setSelectedId(added.id);
      return np;
    });
  }, []);

  const doExpandRing = useCallback((originId: string) => {
    setProject((p) => (p ? expandRing(p, originId, 4).project : p));
  }, []);

  const doClearImage = useCallback((id: string) => {
    blobsRef.current.delete(id);
    setImages((prev) => { const n = new Map(prev); n.delete(id); return n; });
    setProject((p) => (p ? clearTileImage(p, id) : p));
  }, []);

  const updateFeather = useCallback((id: string, side: keyof MapTile["feather"], value: number) => {
    setProject((p) => { if (!p) return p; const t = findTile(p, id); if (!t) return p; return setTileFeather(p, id, { ...t.feather, [side]: value }); });
  }, []);

  const updateOverlap = useCallback((val: number) => {
    setProject((p) => (p ? setOverlap(p, { horizontal: val, vertical: val }) : p));
  }, []);

  // —— 下载 overlap 模板 ——
  const downloadTemplate = useCallback(async (id: string) => {
    if (!project) return;
    const target = findTile(project, id); if (!target) return;
    const cv = templateForTile(target, project.tiles, unit.w, unit.h, images);
    const blob = await canvasToBlob(cv);
    downloadBlob(blob, `map_tile_${id.replace(/,/g, "_")}_overlap_template.png`);
  }, [project, images, unit]);

  // —— 导出拼接大图 ——
  const exportStitched = useCallback(async () => {
    if (!project) return;
    const cv = stitchCanvas(project.tiles, images, unit.w, unit.h);
    downloadBlob(await canvasToBlob(cv), "stitched-map.png");
  }, [project, images, unit]);

  const exportJson = useCallback(() => { if (project) downloadBlob(projectToJsonBlob(project), "map-stitch-project.json"); }, [project]);
  const exportZip = useCallback(async () => { if (project) downloadBlob(await projectToZipBlob(project, blobsRef.current), "map-stitch-project.zip"); }, [project]);

  const importFile = useCallback(async (file: File) => {
    if (file.name.endsWith(".zip")) {
      const { project: np, blobs } = await projectFromZipBlob(file);
      blobsRef.current = blobs;
      setImages(new Map());
      setProject(np);
      // 从中心图恢复 unit
      const center = np.tiles.find((t) => t.id === CENTER_ID);
      if (center?.imageUrl) { const img = await loadImage(center.imageUrl); setUnit({ w: img.naturalWidth, h: img.naturalHeight }); }
    } else {
      setProject(projectFromJson(await file.text()));
    }
  }, []);

  // —— 视口：拖拽平移 + 滚轮缩放 + fit/recenter ——
  const dragRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("[data-tile-ui]")) return; // 点在按钮上不拖
    dragRef.current = { x: e.clientX, y: e.clientY, panX: view.panX, panY: view.panY };
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragRef.current) return;
    setView((v) => ({ ...v, panX: dragRef.current!.panX + (e.clientX - dragRef.current!.x), panY: dragRef.current!.panY + (e.clientY - dragRef.current!.y) }));
  };
  const onPointerUp = () => { dragRef.current = null; };
  const onWheel = (e: React.WheelEvent) => {
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    setView((v) => ({ ...v, zoom: Math.min(8, Math.max(0.05, v.zoom * factor)) }));
  };

  function fitToCenter() {
    const vp = viewportRef.current; if (!vp) return;
    setView({ panX: vp.clientWidth / 2, panY: vp.clientHeight / 2, zoom: 0.5 });
  }
  const fitAll = useCallback(() => {
    const vp = viewportRef.current; if (!vp || !project) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const t of project.tiles) { minX = Math.min(minX, t.x); minY = Math.min(minY, t.y); maxX = Math.max(maxX, t.x + t.width); maxY = Math.max(maxY, t.y + t.height); }
    if (!isFinite(minX)) return;
    const wPx = (maxX - minX) * unit.w, hPx = (maxY - minY) * unit.h;
    const zoom = Math.min(8, Math.max(0.05, Math.min((vp.clientWidth - 80) / wPx, (vp.clientHeight - 80) / hPx)));
    setView({ zoom, panX: vp.clientWidth / 2 - ((minX + maxX) / 2) * unit.w * zoom, panY: vp.clientHeight / 2 - ((minY + maxY) / 2) * unit.h * zoom });
  }, [project, unit]);

  // —— 程序化 API（供无头验收脚本驱动，无需与浏览器下载对话框搏斗）——
  useEffect(() => {
    (window as any).__demo = {
      async setCenterImage(dataUrl: string) { const blob = await dataUrlToBlob(dataUrl); const f = new File([blob], "center.png", { type: blob.type || "image/png" }); await onCenterFile(f); },
      expand(originId: string, dir: Direction) {
        const p = projectRef.current; if (!p) return null;
        const r = expandInDirection(p, originId, dir);
        if (!r.added) return null;
        setProject(r.project); setSelectedId(r.added.id);
        return r.added.id;
      },
      expandRing(originId: string) {
        const p = projectRef.current; if (!p) return [];
        const r = expandRing(p, originId, 4);
        setProject(r.project);
        return r.added.map((t) => t.id);
      },
      async setTileImage(id: string, dataUrl: string) { const blob = await dataUrlToBlob(dataUrl); const url = await setTileBlobAndImage(id, blob); setProject((p) => (p ? completeTile(p, id, url) : p)); },
      setFeather(id: string, feather: MapTile["feather"]) { setProject((p) => (p ? setTileFeather(p, id, feather) : p)); },
      setOverlap(v: number) { updateOverlap(v); },
      async templateDataUrl(id: string) { if (!projectRef.current) return null; const t = findTile(projectRef.current, id); if (!t) return null; const cv = templateForTile(t, projectRef.current.tiles, unitRef.current.w, unitRef.current.h, imagesRef.current); return blobToDataUrl(await canvasToBlob(cv)); },
      async stitchDataUrl() { if (!projectRef.current) return null; const cv = stitchCanvas(projectRef.current.tiles, imagesRef.current, unitRef.current.w, unitRef.current.h); return blobToDataUrl(await canvasToBlob(cv)); },
      projectJson() { return projectRef.current ? JSON.stringify((window as any).__serialize(projectRef.current), null, 2) : null; },
      state() { return projectRef.current ? { overlap: projectRef.current.overlap, tiles: projectRef.current.tiles.map((t) => ({ id: t.id, x: t.x, y: t.y, width: t.width, height: t.height, status: t.status })) } : null; },
      neighborCount(id: string) { if (!projectRef.current) return 0; const t = findTile(projectRef.current, id); return t ? findTemplateNeighbors(t, projectRef.current.tiles).length : 0; },
      async projectZipDataUrl() { if (!projectRef.current) return null; const blob = await projectToZipBlob(projectRef.current, blobsRef.current); return blobToDataUrl(blob); },
      async importZipDataUrl(dataUrl: string) { const blob = await dataUrlToBlob(dataUrl); const f = new File([blob], "proj.zip", { type: "application/zip" }); await importFile(f); },
      importJson(text: string) { setProject(projectFromJson(text)); },
      // 生成一张 unit 尺寸的带标签测试图（供验收脚本，无需外部 AI）。
      async makeTestTile(label: string, hue: number) {
        const c = document.createElement("canvas"); c.width = unitRef.current.w; c.height = unitRef.current.h;
        const g = c.getContext("2d")!;
        g.fillStyle = `hsl(${hue},60%,55%)`; g.fillRect(0, 0, c.width, c.height);
        g.strokeStyle = "rgba(0,0,0,0.5)"; g.lineWidth = 6; g.strokeRect(3, 3, c.width - 6, c.height - 6);
        g.fillStyle = "#fff"; g.font = `bold ${Math.floor(c.width / 8)}px system-ui`; g.textAlign = "center"; g.textBaseline = "middle";
        g.fillText(label, c.width / 2, c.height / 2);
        return blobToDataUrl(await canvasToBlob(c));
      },
      fitAll,
    };
  }, [onCenterFile, setTileBlobAndImage, updateOverlap, fitAll, importFile]);

  // refs 供 __demo 读取最新值
  const projectRef = useRef<Project | null>(null); projectRef.current = project;
  const imagesRef = useRef<ImageMap>(images); imagesRef.current = images;
  const unitRef = useRef(unit); unitRef.current = unit;
  useEffect(() => { (window as any).__serialize = (p: Project) => ({ version: p.version, overlap: p.overlap, tiles: p.tiles.map((t) => ({ id: t.id, x: t.x, y: t.y, width: t.width, height: t.height, status: t.status, feather: t.feather })) }); }, []);

  const selected = project ? findTile(project, selectedId) : undefined;

  // —— 渲染 ——
  const worldToScreen = (wx: number, wy: number) => ({ left: wx * unit.w * view.zoom + view.panX, top: wy * unit.h * view.zoom + view.panY });

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh", fontFamily: "system-ui, sans-serif", fontSize: 13 }}>
      <Toolbar
        hasProject={!!project} overlap={project?.overlap.horizontal ?? 0.15} showBorders={showBorders} previewFeather={previewFeather}
        onCenterFile={onCenterFile} onOverlap={updateOverlap} onToggleBorders={() => setShowBorders((s) => !s)}
        onTogglePreviewFeather={() => setPreviewFeather((s) => !s)} onFit={fitAll} onRecenter={fitToCenter}
        onExportStitched={exportStitched} onExportJson={exportJson} onExportZip={exportZip} onImport={importFile}
      />
      <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
        <div
          ref={viewportRef} data-testid="viewport"
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onWheel={onWheel}
          style={{ position: "relative", flex: 1, overflow: "hidden", background: "#1c1f26", cursor: "grab", touchAction: "none" }}
        >
          {!project && <EmptyHint />}
          {project && project.tiles.map((t) => {
            const pos = worldToScreen(t.x, t.y);
            const w = t.width * unit.w * view.zoom, h = t.height * unit.h * view.zoom;
            const isSel = t.id === selectedId;
            const previewUrl = (previewFeather && featherPreviewUrls.get(t.id)) || t.imageUrl;
            return (
              <div
                key={t.id} data-testid={`tile-${t.id}`} data-status={t.status}
                onClick={() => setSelectedId(t.id)}
                style={{
                  position: "absolute", left: pos.left, top: pos.top, width: w, height: h,
                  outline: showBorders ? `${isSel ? 2 : 1}px solid ${isSel ? "#6cf" : t.status === "complete" ? "#4a7" : "#a74"}` : "none",
                  outlineOffset: -1, boxSizing: "border-box",
                  background: t.status === "complete" ? "transparent" : "rgba(160,120,60,0.12)",
                  display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden",
                }}
              >
                {t.status === "complete" && previewUrl && (
                  <img src={previewUrl} alt={t.id} style={{ width: "100%", height: "100%", imageRendering: "pixelated", display: "block" }} draggable={false} />
                )}
                {showBorders && (
                  <span style={{ position: "absolute", top: 2, left: 2, fontSize: 10, color: "#fff", background: "rgba(0,0,0,0.5)", padding: "0 3px", borderRadius: 2 }}>{t.id}</span>
                )}
                <TileOverlay
                  tile={t} zoom={view.zoom}
                  onExpand={(dir) => doExpand(t.id, dir)}
                  onDownloadTemplate={() => downloadTemplate(t.id)}
                  onUpload={(f) => onTileFile(t.id, f)}
                />
              </div>
            );
          })}
        </div>
        {selected && <SidePanel tile={selected} onFeather={updateFeather} onExpand={(d) => doExpand(selected.id, d)} onExpandRing={() => doExpandRing(selected.id)} onDownloadTemplate={() => downloadTemplate(selected.id)} onClearImage={() => doClearImage(selected.id)} neighbors={project ? findTemplateNeighbors(selected, project.tiles).length : 0} />}
      </div>
    </div>
  );
}

function Toolbar(props: {
  hasProject: boolean; overlap: number; showBorders: boolean; previewFeather: boolean;
  onCenterFile: (f: File) => void; onOverlap: (v: number) => void; onToggleBorders: () => void; onTogglePreviewFeather: () => void;
  onFit: () => void; onRecenter: () => void; onExportStitched: () => void; onExportJson: () => void; onExportZip: () => void; onImport: (f: File) => void;
}) {
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center", padding: "6px 10px", background: "#2a2f3a", color: "#ddd", flexWrap: "wrap", borderBottom: "1px solid #000" }}>
      <strong style={{ color: "#6cf" }}>Frame Map Demo</strong>
      <label style={btn}>上传中心图<input data-testid="center-upload" type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => e.target.files?.[0] && props.onCenterFile(e.target.files[0])} /></label>
      <span>overlap {(props.overlap * 100).toFixed(0)}%</span>
      <input data-testid="overlap-slider" type="range" min={0} max={30} value={Math.round(props.overlap * 100)} onChange={(e) => props.onOverlap(Number(e.target.value) / 100)} />
      <button style={btn} data-testid="toggle-borders" onClick={props.onToggleBorders}>{props.showBorders ? "隐藏边框" : "显示边框"}</button>
      <button style={btn} onClick={props.onTogglePreviewFeather}>{props.previewFeather ? "预览羽化:开" : "预览羽化:关"}</button>
      <button style={btn} data-testid="fit" onClick={props.onFit}>适应全部</button>
      <button style={btn} data-testid="recenter" onClick={props.onRecenter}>回到中心</button>
      <span style={{ flex: 1 }} />
      <button style={btn} data-testid="export-stitched" onClick={props.onExportStitched} disabled={!props.hasProject}>导出拼接PNG</button>
      <button style={btn} data-testid="export-json" onClick={props.onExportJson} disabled={!props.hasProject}>导出JSON</button>
      <button style={btn} data-testid="export-zip" onClick={props.onExportZip} disabled={!props.hasProject}>导出ZIP</button>
      <label style={btn}>导入<input data-testid="import" type="file" accept=".json,.zip" style={{ display: "none" }} onChange={(e) => e.target.files?.[0] && props.onImport(e.target.files[0])} /></label>
    </div>
  );
}

function TileOverlay(props: { tile: MapTile; zoom: number; onExpand: (d: Direction) => void; onDownloadTemplate: () => void; onUpload: (f: File) => void }) {
  const { tile } = props;
  if (props.zoom < 0.25) return null; // 太小不显示按钮，避免糊成一团
  return (
    <div data-tile-ui style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
      {tile.status === "complete" && (
        <>
          {DIRS.map((d) => (
            <button key={d} data-testid={`expand-${d}-${tile.id}`} onClick={(e) => { e.stopPropagation(); props.onExpand(d); }}
              style={{ ...arrowBtn(d), pointerEvents: "auto" }} title={`向${DIR_LABEL[d]}扩展`}>{DIR_LABEL[d][0]}</button>
          ))}
        </>
      )}
      {tile.status === "empty" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 4, pointerEvents: "auto" }}>
          <button style={miniBtn} data-testid={`download-template-${tile.id}`} onClick={(e) => { e.stopPropagation(); props.onDownloadTemplate(); }}>下载模板</button>
          <label style={miniBtn}>上传新图<input data-testid={`upload-${tile.id}`} type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => e.target.files?.[0] && props.onUpload(e.target.files[0])} /></label>
        </div>
      )}
    </div>
  );
}

function SidePanel(props: { tile: MapTile; neighbors: number; onFeather: (id: string, side: keyof MapTile["feather"], v: number) => void; onExpand: (d: Direction) => void; onExpandRing: () => void; onDownloadTemplate: () => void; onClearImage: () => void }) {
  const { tile } = props;
  return (
    <div style={{ width: 240, background: "#232833", color: "#ddd", padding: 12, overflowY: "auto", borderLeft: "1px solid #000" }}>
      <div style={{ fontWeight: 600, color: "#6cf" }}>选中 tile: {tile.id}</div>
      <div style={{ opacity: 0.8, margin: "4px 0" }}>状态: {tile.status} · 单位 {tile.width}×{tile.height}</div>
      <div style={{ opacity: 0.8, marginBottom: 8 }}>相交已完成邻居: {props.neighbors}</div>
      {tile.status === "complete" ? (
        <>
          <div style={{ margin: "8px 0 4px", fontWeight: 600 }}>向外扩展</div>
          <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
            {DIRS.map((d) => <button key={d} style={btn} onClick={() => props.onExpand(d)}>{DIR_LABEL[d]}</button>)}
            <button style={btn} onClick={props.onExpandRing}>整圈</button>
          </div>
          <div style={{ margin: "12px 0 4px", fontWeight: 600 }}>四边羽化（导出时生效，%）</div>
          {(["top", "right", "bottom", "left"] as const).map((side) => (
            <div key={side} style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 2 }}>
              <span style={{ width: 44 }}>{side}</span>
              <input data-testid={`feather-${side}-${tile.id}`} type="range" min={0} max={50} step={5} value={tile.feather[side]} onChange={(e) => props.onFeather(tile.id, side, Number(e.target.value))} style={{ flex: 1 }} />
              <span style={{ width: 28, textAlign: "right" }}>{tile.feather[side]}</span>
            </div>
          ))}
          {tile.id !== CENTER_ID && <button style={{ ...btn, marginTop: 10 }} onClick={props.onClearImage}>卸载图片</button>}
        </>
      ) : (
        <>
          <button style={{ ...btn, width: "100%", marginBottom: 6 }} onClick={props.onDownloadTemplate}>下载 overlap 模板</button>
          <div style={{ opacity: 0.7 }}>用外部工具（Gemini/Seedream）基于模板生成后，点 tile 上的「上传新图」。</div>
        </>
      )}
    </div>
  );
}

function EmptyHint() {
  return <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", color: "#889", flexDirection: "column", gap: 8 }}>
    <div style={{ fontSize: 18 }}>先「上传中心图」，然后从中心 tile 向四周扩展</div>
    <div style={{ opacity: 0.7 }}>拖拽平移 · 滚轮缩放 · 完成 tile 有方向箭头 · 空 tile 可下载模板/上传</div>
  </div>;
}

// —— 样式 ——
const btn: React.CSSProperties = { background: "#3a4150", color: "#ddd", border: "1px solid #556", borderRadius: 4, padding: "4px 8px", cursor: "pointer", fontSize: 12 };
const miniBtn: React.CSSProperties = { ...btn, fontSize: 11, padding: "3px 6px" };
function arrowBtn(d: Direction): React.CSSProperties {
  const base: React.CSSProperties = { position: "absolute", background: "rgba(40,120,220,0.85)", color: "#fff", border: "none", borderRadius: 4, width: 26, height: 22, cursor: "pointer", fontSize: 13, lineHeight: "20px" };
  if (d === "up") return { ...base, top: 2, left: "50%", transform: "translateX(-50%)" };
  if (d === "down") return { ...base, bottom: 2, left: "50%", transform: "translateX(-50%)" };
  if (d === "left") return { ...base, left: 2, top: "50%", transform: "translateY(-50%)" };
  return { ...base, right: 2, top: "50%", transform: "translateY(-50%)" };
}
