"""Ajudante do teste de consistencia (roda com o Python do ComfyUI: precisa de PIL, torch e do pacote comfy).

  python consist.py crop <sprite_rgba.png> <saida_cabeca.png> <saida_branco.png> <meta.json>
  python consist.py report <pasta_da_rodada>
"""
import json
import os
import sys

from PIL import Image, ImageDraw, ImageFont

COMFY_DIR = os.environ.get('COMFY_DIR', r'D:\Comfy\ComfyUI')
CLIP_VISION = os.environ.get('CLIP_VISION', r'E:\Krita\ComfyUI\models\clip_vision\clip-vision_vit-h.safetensors')
HEAD_FRAC = 0.17  # altura da cabeca ~ 1/6 da figura (anime)


def on_white(im):
    im = im.convert('RGBA')
    bg = Image.new('RGBA', im.size, (255, 255, 255, 255))
    bg.alpha_composite(im)
    return bg.convert('RGB')


def square(im, size=None):
    w, h = im.size
    s = max(w, h)
    out = Image.new('RGB', (s, s), (255, 255, 255))
    out.paste(im, ((s - w) // 2, (s - h) // 2))
    return out.resize((size, size), Image.LANCZOS) if size else out


def analyze(path):
    """bbox da figura (alfa) e quadrado da cabeca (faixa do topo, maior bloco continuo de colunas)."""
    im = Image.open(path).convert('RGBA')
    W, H = im.size
    a = im.getchannel('A').point(lambda v: 255 if v > 127 else 0)
    bbox = a.getbbox()
    if not bbox:
        return im, None, None
    x0, y0, x1, y1 = bbox
    fh = y1 - y0
    band = max(8, int(fh * HEAD_FRAC))
    px = a.load()
    cols = [sum(1 for y in range(y0, min(H, y0 + band)) if px[x, y]) for x in range(W)]
    best = max(range(W), key=lambda x: cols[x])
    l = best
    while l > 0 and cols[l - 1] > 0:
        l -= 1
    r = best
    while r < W - 1 and cols[r + 1] > 0:
        r += 1
    cx = (l + r) / 2
    side = int(max(r - l, band) * 1.1)
    hx0 = int(max(0, cx - side / 2))
    hy0 = max(0, y0 - int(band * 0.05))
    head = (hx0, hy0, min(W, hx0 + side), min(H, hy0 + side))
    return im, bbox, head


def cmd_crop(src, out_head, out_white, out_meta):
    im, bbox, head = analyze(src)
    if not bbox:
        raise SystemExit('sprite sem alfa')
    white = on_white(im)
    white.save(out_white)
    square(white.crop(head), 512).save(out_head)
    # so o rosto (sem topo do cabelo nem gola/capuz): referencia que nao vaza penteado/roupa
    hx0, hy0, hx1, hy1 = head
    hw, hh = hx1 - hx0, hy1 - hy0
    face = (int(hx0 + hw * 0.18), int(hy0 + hh * 0.28), int(hx1 - hw * 0.18), int(hy0 + hh * 0.92))
    square(white.crop(face), 512).save(out_head.replace('.png', '-rosto.png'))
    W, H = im.size
    with open(out_meta, 'w', encoding='utf-8') as f:
        json.dump({'size': [W, H], 'bbox': bbox, 'head': head,
                   'headNorm': {'x': head[0] / W, 'y': head[1] / H, 'w': (head[2] - head[0]) / W, 'h': (head[3] - head[1]) / H}}, f)


# ---------- relatorio ----------

def load_clip():
    # CPU: a GPU esta ocupada pelo ComfyUI. Como biblioteca o comfy ignora sys.argv, entao esconde a GPU do torch.
    os.environ['CUDA_VISIBLE_DEVICES'] = ''
    sys.argv = [sys.argv[0], '--cpu']
    sys.path.insert(0, COMFY_DIR)
    import comfy.options  # noqa: E402
    comfy.options.enable_args_parsing()
    import torch  # noqa: E402
    torch.set_grad_enabled(False)
    import comfy.clip_vision  # noqa: E402
    return comfy.clip_vision.load(CLIP_VISION)


def embed(cv, pil):
    import numpy as np
    import torch
    t = torch.from_numpy(np.asarray(square(pil, 448)).astype('float32') / 255.0)[None]
    e = cv.encode_image(t)['image_embeds'][0]
    return e / e.norm()


def font(size):
    for f in ['C:/Windows/Fonts/segoeui.ttf', 'C:/Windows/Fonts/arial.ttf']:
        if os.path.exists(f):
            return ImageFont.truetype(f, size)
    return ImageFont.load_default()


def sheet(rows, out, cell=(190, 278), head=False):
    """rows: [(titulo_da_linha, [(legenda, caminho), ...])]"""
    cols = max(len(r[1]) for r in rows)
    lw, cw, ch, lab = 120, cell[0], cell[1], 22
    img = Image.new('RGB', (lw + cols * cw, len(rows) * (ch + lab)), (32, 34, 40))
    d = ImageDraw.Draw(img)
    f, fb = font(13), font(15)
    for ri, (title, cells) in enumerate(rows):
        y = ri * (ch + lab)
        d.text((6, y + ch // 2), title, fill=(230, 230, 230), font=fb)
        for ci, (cap, p) in enumerate(cells):
            x = lw + ci * cw
            if p and os.path.exists(p):
                im, bbox, hd = analyze(p)
                pic = on_white(im)
                if head and hd:
                    pic = square(pic.crop(hd))
                pic.thumbnail((cw - 6, ch - 6), Image.LANCZOS)
                img.paste(pic, (x + (cw - pic.width) // 2, y + 3))
            d.text((x + 4, y + ch + 2), cap, fill=(200, 200, 120), font=f)
    img.save(out)


def cmd_report(run):
    man = json.load(open(os.path.join(run, 'manifest.json'), encoding='utf-8'))
    cv = load_clip()
    results = []
    chars = sorted({e['char'] for e in man})
    md = ['# Relatório de consistência', '', 'cos = similaridade CLIP ViT-H com o sprite base (1.0 = idêntico). altura = altura da figura / base.', '']
    for c in chars:
        es = [e for e in man if e['char'] == c]
        base = next(e for e in es if e['category'] == 'base')
        bim, bb, bh = analyze(base['file'])
        bw = on_white(bim)
        e_full, e_head = embed(cv, bw), embed(cv, bw.crop(bh))
        bheight = bb[3] - bb[1]
        for e in es:
            if e is base:
                continue
            im, bbox, hd = analyze(e['file'])
            if not bbox:
                continue
            w = on_white(im)
            r = dict(e, cosFull=float(embed(cv, w) @ e_full), cosHead=float(embed(cv, w.crop(hd)) @ e_head), height=(bbox[3] - bbox[1]) / bheight)
            results.append(r)
        # folhas
        strategies = sorted({e['strategy'] for e in es if e['category'] in ('pose', 'outfit', 'hair')})
        expr = [e for e in es if e['category'] == 'expression']
        rows = [('base + expr', [('base', base['file'])] + [(e['variant'], e['file']) for e in expr])]
        for s in strategies:
            vs = [e for e in es if e['strategy'] == s and e['category'] in ('pose', 'outfit', 'hair')]
            rows.append((s, [('base', base['file'])] + [(f"{e['category'][:4]}:{e['variant']}", e['file']) for e in vs]))
        sheet(rows, os.path.join(run, f'{c}-corpo.png'))
        sheet(rows, os.path.join(run, f'{c}-rosto.png'), cell=(150, 150), head=True)

        md += [f'## {c}', '', f'![corpo]({c}-corpo.png)', '', f'![rosto]({c}-rosto.png)', '',
               '| estratégia | categoria | cos rosto | cos corpo | altura |', '|---|---|---|---|---|']
        rs = [r for r in results if r['char'] == c]
        for key in sorted({(r['strategy'], r['category']) for r in rs}):
            g = [r for r in rs if (r['strategy'], r['category']) == key]
            avg = lambda k: sum(r[k] for r in g) / len(g)
            md.append(f'| {key[0]} | {key[1]} | {avg("cosHead"):.3f} | {avg("cosFull"):.3f} | {avg("height"):.2f} |')
        md.append('')

    md += ['## Média geral por estratégia (poses, roupas, penteados)', '', '| estratégia | cos rosto | cos corpo | desvio de altura (roupa/penteado) |', '|---|---|---|---|']
    for s in sorted({r['strategy'] for r in results if r['category'] in ('pose', 'outfit', 'hair')}):
        g = [r for r in results if r['strategy'] == s and r['category'] in ('pose', 'outfit', 'hair')]
        gh = [r for r in g if r['category'] in ('outfit', 'hair')]
        dev = sum(abs(r['height'] - 1) for r in gh) / max(1, len(gh))
        md.append(f'| {s} | {sum(r["cosHead"] for r in g) / len(g):.3f} | {sum(r["cosFull"] for r in g) / len(g):.3f} | {dev:.1%} |')
    json.dump(results, open(os.path.join(run, 'metrics.json'), 'w', encoding='utf-8'), indent=1)
    open(os.path.join(run, 'relatorio.md'), 'w', encoding='utf-8').write('\n'.join(md) + '\n')
    print('ok', len(results))


if __name__ == '__main__':
    cmd = sys.argv[1]
    if cmd == 'crop':
        cmd_crop(*sys.argv[2:6])
    elif cmd == 'mask':  # mask <imagem_ref_tamanho> <saida> <json headNorm>
        ref = Image.open(sys.argv[2])
        W, H = ref.size
        r = json.loads(sys.argv[4])
        m = Image.new('RGB', (W, H), (0, 0, 0))
        ImageDraw.Draw(m).rectangle([int(r['x'] * W), int(r['y'] * H), int((r['x'] + r['w']) * W), int((r['y'] + r['h']) * H)], fill=(255, 255, 255))
        m.save(sys.argv[3])
    elif cmd == 'report':
        cmd_report(sys.argv[2])
