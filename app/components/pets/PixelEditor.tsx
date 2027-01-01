"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Modal from "@/app/components/Modal";
import type { Art } from "@/lib/pets";

const SIZES = [16, 24, 32, 48, 64];
const TOOLS = [["pen", "Pen"], ["erase", "Erase"], ["fill", "Fill"], ["swap", "Swap color"], ["pick", "Pick color"]] as const;
type Tool = (typeof TOOLS)[number][0];
const PALETTE = ["#0b0616", "#ffffff", "#94a3b8", "#475569", "#ef4444", "#fb923c", "#facc15", "#4ade80", "#15803d", "#22d3ee", "#3b82f6", "#1e3a8a", "#a855f7", "#f472b6", "#fde6c4", "#8a5a2b"];
const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

/** A grid to draw on. The picture is the canvas itself, one pixel per square, shown enlarged. */
export default function PixelEditor({ title, start, onSave, onClose }: { title: string; start: Art | null; onSave: (src: string) => void; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const undo = useRef<ImageData[]>([]), redo = useRef<ImageData[]>([]), last = useRef<[number, number] | null>(null);
  const [, tick] = useState(0);
  const [size, setSize] = useState(32);
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState("#a855f7");
  const [mirror, setMirror] = useState(false);
  const ctx = () => canvas.current!.getContext("2d", { willReadFrequently: true })!;
  const grab = () => ctx().getImageData(0, 0, canvas.current!.width, canvas.current!.height);

  /** Shows a picture at its own size. */
  const show = useCallback((d: ImageData) => { const c = canvas.current!; c.width = d.width; c.height = d.height; c.getContext("2d")!.putImageData(d, 0, 0); setSize(d.width); }, []);

  // Small pictures can be drawn over. Larger ones, like photos, start from an empty grid.
  const src = start?.src;
  useEffect(() => {
    if (!src) return;
    let off = false;
    const img = new Image();
    img.onload = () => {
      const side = Math.max(img.naturalWidth, img.naturalHeight), n = SIZES.find(s => s >= side), c = canvas.current;
      if (off || !n || !c) return;
      c.width = c.height = n;
      c.getContext("2d")!.drawImage(img, Math.floor((n - img.naturalWidth) / 2), n - img.naturalHeight);
      setSize(n);
    };
    img.src = src;
    return () => { off = true; };
  }, [src]);

  const remember = () => { undo.current = [...undo.current.slice(-49), grab()]; redo.current = []; tick(n => n + 1); };
  const step = (a: typeof undo, b: typeof undo) => { const d = a.current.pop(); if (!d) return; b.current.push(grab()); show(d); tick(n => n + 1); };

  function resize(n: number) {
    remember();
    const old = document.createElement("canvas"), c = canvas.current!;
    old.width = c.width; old.height = c.height;
    old.getContext("2d")!.drawImage(c, 0, 0);
    c.width = c.height = n;
    ctx().drawImage(old, Math.floor((n - old.width) / 2), n - old.height); // stays centered on the floor
    setSize(n);
  }

  const cell = (e: React.PointerEvent): [number, number] => {
    const c = canvas.current!, r = c.getBoundingClientRect();
    return [Math.floor((e.clientX - r.left) / r.width * c.width), Math.floor((e.clientY - r.top) / r.height * c.height)];
  };
  function dot(x: number, y: number) {
    const g = ctx(), w = canvas.current!.width;
    for (const px of mirror ? [x, w - 1 - x] : [x]) {
      g.clearRect(px, y, 1, 1);
      if (tool === "pen") { g.fillStyle = color; g.fillRect(px, y, 1, 1); }
    }
  }
  /** Fill: touching squares of the same color. Swap: every square of that color. */
  function flood(x: number, y: number, everywhere: boolean) {
    const d = grab(), w = d.width, px = new Uint32Array(d.data.buffer), from = px[y * w + x];
    const [r, g, b] = rgb(color), to = ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
    if (from === to) return;
    if (everywhere) px.forEach((v, i) => { if (v === from) px[i] = to; });
    else {
      const todo = [y * w + x];
      while (todo.length) {
        const i = todo.pop()!;
        if (px[i] !== from) continue;
        px[i] = to;
        if (i % w) todo.push(i - 1);
        if (i % w < w - 1) todo.push(i + 1);
        if (i >= w) todo.push(i - w);
        if (i < px.length - w) todo.push(i + w);
      }
    }
    ctx().putImageData(d, 0, 0);
  }

  function down(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!e.isPrimary || e.button) return;
    e.preventDefault();
    const [x, y] = cell(e), n = canvas.current!.width;
    if (x < 0 || y < 0 || x >= n || y >= n) return;
    if (tool === "pick") {
      const [r, g, b, a] = ctx().getImageData(x, y, 1, 1).data;
      if (a) { setColor("#" + [r, g, b].map(v => v.toString(16).padStart(2, "0")).join("")); setTool("pen"); }
      return;
    }
    remember();
    if (tool === "fill" || tool === "swap") return flood(x, y, tool === "swap");
    e.currentTarget.setPointerCapture(e.pointerId);
    last.current = [x, y];
    dot(x, y);
  }
  function move(e: React.PointerEvent) {
    if (!last.current || !e.isPrimary) return;
    const [x, y] = cell(e), [a, b] = last.current, n = Math.max(Math.abs(x - a), Math.abs(y - b));
    for (let i = 1; i <= n; i++) dot(Math.round(a + (x - a) * i / n), Math.round(b + (y - b) * i / n)); // no gaps on fast strokes
    last.current = [x, y];
  }
  const close = () => { if (!undo.current.length || confirm("Close without keeping this drawing?")) onClose(); };
  function save() {
    if (!new Uint32Array(grab().data.buffer).some(v => v)) return onClose();
    onSave(canvas.current!.toDataURL("image/png"));
  }

  return (
    <Modal title={title} wide onClose={close} footer={<><button className="btn-secondary" onClick={close}>Cancel</button><button className="btn-primary" onClick={save}>Use drawing</button></>}>
      <div className="pixel-editor">
        <canvas ref={canvas} width={32} height={32} className="pixel-canvas" aria-label="Drawing" style={{ "--cells": size } as React.CSSProperties}
          onPointerDown={down} onPointerMove={move} onPointerUp={() => { last.current = null; }} onPointerCancel={() => { last.current = null; }} />
        <div className="pixel-row">{TOOLS.map(([t, label]) => <button key={t} type="button" className={`filter-chip ${tool === t ? "active" : ""}`} aria-pressed={tool === t} onClick={() => setTool(t)}>{label}</button>)}</div>
        <div className="pixel-row">
          <input type="color" aria-label="Color" value={color} onChange={e => setColor(e.target.value)} />
          {PALETTE.map(c => <button key={c} type="button" className={`pixel-color ${c === color ? "on" : ""}`} style={{ background: c }} aria-label={c} onClick={() => setColor(c)} />)}
        </div>
        <div className="pixel-row">
          <button type="button" className="btn-secondary btn-sm" disabled={!undo.current.length} onClick={() => step(undo, redo)}>Undo</button>
          <button type="button" className="btn-secondary btn-sm" disabled={!redo.current.length} onClick={() => step(redo, undo)}>Redo</button>
          <button type="button" className="btn-secondary btn-sm" onClick={() => { remember(); ctx().clearRect(0, 0, size, size); }}>Clear</button>
          <button type="button" className={`filter-chip ${mirror ? "active" : ""}`} aria-pressed={mirror} onClick={() => setMirror(!mirror)}>Mirror</button>
          <select className="form-select" aria-label="Grid size" value={size} onChange={e => resize(Number(e.target.value))}>{SIZES.map(n => <option key={n} value={n}>{n} × {n}</option>)}</select>
        </div>
      </div>
    </Modal>
  );
}
