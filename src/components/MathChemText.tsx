import React, { useEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import 'katex/contrib/mhchem';
import SmilesDrawer from 'smiles-drawer';

interface MathChemTextProps {
  text: string;
  compact?: boolean;
  className?: string;
}

type Segment =
  | { type: 'text'; value: string }
  | { type: 'math'; expr: string; displayMode: boolean }
  | { type: 'chem'; smiles: string; caption?: string; block: boolean };

function useIsDarkMode(): boolean {
  const [isDark, setIsDark] = useState(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : false
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const sync = () => setIsDark(root.classList.contains('dark'));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  return isDark;
}

const KatexNode: React.FC<{ expr: string; displayMode: boolean }> = ({ expr, displayMode }) => {
  const containerRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    try {
      katex.render(expr.trim(), el, {
        displayMode,
        throwOnError: false,
        strict: false,
        trust: false,
        output: 'htmlAndMathml',
      });
    } catch {
      el.textContent = expr;
    }
  }, [expr, displayMode]);

  return (
    <span
      ref={containerRef}
      className={
        displayMode
          ? 'my-2 block max-w-full overflow-x-auto py-1 text-center'
          : 'inline-block max-w-full align-baseline'
      }
    />
  );
};

const CHEM_THEMES = {
  light: {
    C: '#0f172a',
    O: '#dc2626',
    N: '#2563eb',
    F: '#059669',
    CL: '#059669',
    BR: '#b45309',
    I: '#7c3aed',
    P: '#d97706',
    S: '#ca8a04',
    B: '#d97706',
    SI: '#475569',
    H: '#334155',
    BACKGROUND: 'transparent',
  },
  dark: {
    C: '#f8fafc',
    O: '#f87171',
    N: '#60a5fa',
    F: '#34d399',
    CL: '#34d399',
    BR: '#fbbf24',
    I: '#c084fc',
    P: '#fbbf24',
    S: '#facc15',
    B: '#fbbf24',
    SI: '#94a3b8',
    H: '#cbd5e1',
    BACKGROUND: 'transparent',
  },
};

const ChemStructureSvg: React.FC<{
  smiles: string;
  caption?: string;
  block: boolean;
  compact?: boolean;
}> = ({ smiles, caption, block, compact = false }) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [failed, setFailed] = useState(false);
  const isDark = useIsDarkMode();
  const cleanSmiles = smiles.trim();

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || !cleanSmiles) return;

    while (svgEl.firstChild) {
      svgEl.removeChild(svgEl.firstChild);
    }
    svgEl.removeAttribute('width');
    svgEl.removeAttribute('height');
    svgEl.removeAttribute('viewBox');
    setFailed(false);

    let cancelled = false;
    try {
      const drawer = new SmilesDrawer.SmiDrawer(
        {
          width: compact ? 180 : 280,
          height: compact ? 130 : 190,
          bondThickness: compact ? 1.35 : 1.55,
          bondLength: compact ? 15 : 19,
          shortBondLength: 0.85,
          bondSpacing: compact ? 3.2 : 4,
          atomVisualization: 'default',
          isomeric: true,
          debug: false,
          terminalCarbons: false,
          explicitHydrogens: false,
          overlapSensitivity: 0.42,
          overlapResolutionIterations: 2,
          compactDrawing: false,
          fontFamily: "'Plus Jakarta Sans', 'DM Sans', sans-serif",
          fontSizeLarge: compact ? 10 : 12,
          fontSizeSmall: compact ? 6.5 : 8,
          padding: compact ? 10 : 14,
          themes: CHEM_THEMES,
        },
        {
          scale: 1,
          fontSize: compact ? 9 : 11,
          fontFamily: "'Plus Jakarta Sans', 'DM Sans', sans-serif",
          spacing: 12,
          plus: { size: 9, thickness: 1.4 },
          arrow: { length: 42, headSize: 5.5, thickness: 1.4, margin: 6 },
        }
      );

      drawer.draw(
        cleanSmiles,
        svgEl,
        isDark ? 'dark' : 'light',
        () => {
          if (cancelled || !svgRef.current) return;
          const el = svgRef.current;
          const w = parseFloat(el.getAttribute('width') || '0');
          const h = parseFloat(el.getAttribute('height') || '0');
          if (w > 0 && h > 0 && !el.getAttribute('viewBox')) {
            el.setAttribute('viewBox', `0 0 ${w} ${h}`);
          }
          el.removeAttribute('width');
          el.removeAttribute('height');
          el.style.background = 'transparent';
        },
        () => {
          if (!cancelled) setFailed(true);
        }
      );
    } catch {
      setFailed(true);
    }

    return () => {
      cancelled = true;
    };
  }, [cleanSmiles, isDark, compact]);

  if (failed || !cleanSmiles) {
    return (
      <span className="mx-1 inline-flex items-center rounded-md border border-slate-300 bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
        {caption ? `${caption} (${cleanSmiles})` : cleanSmiles}
      </span>
    );
  }

  return (
    <span
      className={
        block
          ? 'my-2.5 flex w-fit max-w-full flex-col items-center rounded-xl border border-slate-200 bg-white/95 px-4 py-2.5 dark:border-slate-700 dark:bg-slate-900/95'
          : 'mx-1.5 my-1 inline-flex max-w-full flex-col items-center rounded-xl border border-slate-200 bg-white/95 px-3 py-1.5 align-middle dark:border-slate-700 dark:bg-slate-900/95'
      }
    >
      <svg
        ref={svgRef}
        aria-label={caption || `Chemical structure: ${cleanSmiles}`}
        className={
          compact
            ? 'h-20 w-auto max-w-[200px] sm:h-24 sm:max-w-[240px]'
            : block
            ? 'h-36 w-auto max-w-[340px] sm:h-44 sm:max-w-[420px]'
            : 'h-24 w-auto max-w-[240px] sm:h-28 sm:max-w-[280px]'
        }
      />
      {caption && (
        <span className="mt-1 text-center text-[11px] font-medium text-slate-600 dark:text-slate-300">
          {caption}
        </span>
      )}
    </span>
  );
};

function findClosingBrace(input: string, openBraceIdx: number): number {
  let depth = 0;
  for (let i = openBraceIdx; i < input.length; i++) {
    const ch = input[i];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parseRichAcademicSegments(raw: string): Segment[] {
  if (!raw) return [];
  const text = String(raw);
  const segments: Segment[] = [];
  let cursor = 0;

  const pushText = (slice: string) => {
    if (!slice) return;
    const prev = segments[segments.length - 1];
    if (prev && prev.type === 'text') {
      prev.value += slice;
    } else {
      segments.push({ type: 'text', value: slice });
    }
  };

  while (cursor < text.length) {
    // 1. Fenced ```smiles or ```chem code blocks
    if (text.startsWith('```', cursor)) {
      const fenceMatch = text.slice(cursor).match(/^```(?:smiles|chem)\s*\n?([\s\S]*?)```/i);
      if (fenceMatch) {
        const inner = fenceMatch[1].trim();
        const [smilesPart, captionPart] = inner.split('|').map((s) => s.trim());
        if (smilesPart) {
          segments.push({ type: 'chem', smiles: smilesPart, caption: captionPart || undefined, block: true });
        }
        cursor += fenceMatch[0].length;
        continue;
      }
    }

    // 2. [chem:SMILES] or [chem:SMILES|Caption]
    if (text[cursor] === '[' && text.slice(cursor, cursor + 6).toLowerCase() === '[chem:') {
      const closeBracket = text.indexOf(']', cursor + 6);
      if (closeBracket !== -1 && !text.slice(cursor + 6, closeBracket).includes('\n')) {
        const rawInner = text.slice(cursor + 6, closeBracket).trim();
        const pipeIdx = rawInner.indexOf('|');
        const smilesPart = (pipeIdx >= 0 ? rawInner.slice(0, pipeIdx) : rawInner).trim();
        const captionPart = pipeIdx >= 0 ? rawInner.slice(pipeIdx + 1).trim() : undefined;
        if (smilesPart) {
          segments.push({
            type: 'chem',
            smiles: smilesPart,
            caption: captionPart || undefined,
            block: false,
          });
        }
        cursor = closeBracket + 1;
        continue;
      }
    }

    // 3. Display math $$...$$
    if (text.startsWith('$$', cursor)) {
      const closeIdx = text.indexOf('$$', cursor + 2);
      if (closeIdx !== -1) {
        const expr = text.slice(cursor + 2, closeIdx).trim();
        if (expr) {
          segments.push({ type: 'math', expr, displayMode: true });
        }
        cursor = closeIdx + 2;
        continue;
      }
    }

    // 4. Display math \[...\]
    if (text.startsWith('\\[', cursor)) {
      const closeIdx = text.indexOf('\\]', cursor + 2);
      if (closeIdx !== -1) {
        const expr = text.slice(cursor + 2, closeIdx).trim();
        if (expr) {
          segments.push({ type: 'math', expr, displayMode: true });
        }
        cursor = closeIdx + 2;
        continue;
      }
    }

    // 5. Inline math \(...\)
    if (text.startsWith('\\(', cursor)) {
      const closeIdx = text.indexOf('\\)', cursor + 2);
      if (closeIdx !== -1) {
        const expr = text.slice(cursor + 2, closeIdx).trim();
        if (expr) {
          segments.push({ type: 'math', expr, displayMode: false });
        }
        cursor = closeIdx + 2;
        continue;
      }
    }

    // 6. Inline math $...$
    if (text[cursor] === '$' && (cursor === 0 || text[cursor - 1] !== '\\')) {
      let closeIdx = -1;
      for (let j = cursor + 1; j < text.length; j++) {
        if (text[j] === '\n') break;
        if (text[j] === '$' && text[j - 1] !== '\\') {
          closeIdx = j;
          break;
        }
      }
      if (closeIdx > cursor + 1) {
        const inner = text.slice(cursor + 1, closeIdx);
        const looksLikePureCurrency = /^\s*\d+(?:[.,]\d+)?\s*$/.test(inner);
        if (!looksLikePureCurrency) {
          segments.push({ type: 'math', expr: inner, displayMode: false });
          cursor = closeIdx + 1;
          continue;
        }
      }
    }

    // 7. Standalone \ce{...} or \pu{...} outside $...$
    if (text.startsWith('\\ce{', cursor) || text.startsWith('\\pu{', cursor)) {
      const braceStart = cursor + 3;
      const braceEnd = findClosingBrace(text, braceStart);
      if (braceEnd !== -1) {
        const expr = text.slice(cursor, braceEnd + 1);
        segments.push({ type: 'math', expr, displayMode: false });
        cursor = braceEnd + 1;
        continue;
      }
    }

    // Advance plain text cleanly until next candidate token
    let nextPos = text.length;
    for (const marker of ['```', '[chem:', '[CHEM:', '$$', '\\[', '\\(', '$', '\\ce{', '\\pu{']) {
      const idx = text.indexOf(marker, cursor + 1);
      if (idx !== -1 && idx < nextPos) {
        nextPos = idx;
      }
    }
    pushText(text.slice(cursor, nextPos));
    cursor = nextPos;
  }

  return segments;
}

export default function MathChemText({ text, compact = false, className = '' }: MathChemTextProps) {
  const segments = useMemo(() => parseRichAcademicSegments(text), [text]);

  if (!text) return null;

  return (
    <span className={`break-words ${className}`}>
      {segments.map((seg, idx) => {
        if (seg.type === 'text') {
          return <React.Fragment key={idx}>{seg.value}</React.Fragment>;
        }
        if (seg.type === 'math') {
          return <KatexNode key={idx} expr={seg.expr} displayMode={seg.displayMode} />;
        }
        return (
          <ChemStructureSvg
            key={idx}
            smiles={seg.smiles}
            caption={seg.caption}
            block={seg.block}
            compact={compact}
          />
        );
      })}
    </span>
  );
}
