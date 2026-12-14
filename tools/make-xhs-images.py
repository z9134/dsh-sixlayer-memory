"""生成小红书宣传图（1080x1440，6 张）。

设计：深色科技风 + 大字号 + 一图一句话，手机上缩略图也能看清主标题。
输出到 media/xhs/，另外生成一张九宫格预览拼图。
"""
import os
import math
from PIL import Image, ImageDraw, ImageFont, ImageFilter

W, H = 1080, 1440
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'media', 'xhs')
os.makedirs(OUT, exist_ok=True)

FONT_BD = 'C:/Windows/Fonts/msyhbd.ttc'
FONT_RG = 'C:/Windows/Fonts/msyh.ttc'
FONT_MONO = 'C:/Windows/Fonts/consola.ttf'

BG_TOP = (10, 18, 32)
BG_BOT = (17, 30, 52)
ACCENT = (127, 178, 255)
ACCENT2 = (154, 230, 180)
WARN = (255, 138, 138)
DIM = (127, 156, 189)
WHITE = (255, 255, 255)


def font(path, size):
    return ImageFont.truetype(path, size, index=0)


def gradient_bg(with_glow=True):
    img = Image.new('RGB', (W, H), BG_TOP)
    d = ImageDraw.Draw(img)
    for y in range(H):
        t = y / H
        c = tuple(int(BG_TOP[i] + (BG_BOT[i] - BG_TOP[i]) * t) for i in range(3))
        d.line([(0, y), (W, y)], fill=c)
    if with_glow:
        glow = Image.new('RGB', (W, H), (0, 0, 0))
        gd = ImageDraw.Draw(glow)
        gd.ellipse([-300, -420, 900, 480], fill=(20, 48, 92))
        gd.ellipse([500, 900, 1400, 1800], fill=(28, 40, 78))
        glow = glow.filter(ImageFilter.GaussianBlur(180))
        img = Image.blend(img, Image.blend(img, glow, 0.55), 0.75)
    return img


def center_text(d, text, f, y, fill, spacing=0):
    """居中的单行文字，返回高度。"""
    box = d.textbbox((0, 0), text, font=f)
    tw = box[2] - box[0]
    d.text(((W - tw) / 2, y), text, font=f, fill=fill)
    return box[3] - box[1]


def wrap_lines(d, text, f, max_w):
    lines = []
    cur = ''
    for ch in text:
        if ch == '\n':
            lines.append(cur)
            cur = ''
            continue
        t = cur + ch
        if d.textlength(t, font=f) > max_w and cur:
            lines.append(cur)
            cur = ch
        else:
            cur = t
    if cur:
        lines.append(cur)
    return lines


def draw_para(d, text, f, y, fill, max_w=880, line_gap=18, align='center'):
    lines = wrap_lines(d, text, f, max_w)
    for line in lines:
        tw = d.textlength(line, font=f)
        x = (W - tw) / 2 if align == 'center' else 100
        d.text((x, y), line, font=f, fill=fill)
        bbox = d.textbbox((0, 0), line, font=f)
        y += (bbox[3] - bbox[1]) + line_gap
    return y


def badge(d, text, y, color=ACCENT):
    f = font(FONT_BD, 34)
    tw = d.textlength(text, font=f)
    pad_x, pad_y = 28, 14
    box_w, box_h = tw + pad_x * 2, 34 + pad_y * 2
    x = (W - box_w) / 2
    d.rounded_rectangle([x, y, x + box_w, y + box_h], radius=box_h / 2,
                        outline=color, width=3, fill=(color[0] // 8, color[1] // 8, color[2] // 10))
    d.text((x + pad_x, y + pad_y - 2), text, font=f, fill=color)
    return box_h


def footer(d, page, total, tag='dsh-sixlayer-memory'):
    f = font(FONT_RG, 26)
    d.text((80, H - 90), tag, font=f, fill=DIM)
    s = f'{page}/{total}'
    tw = d.textlength(s, font=f)
    d.text((W - 80 - tw, H - 90), s, font=f, fill=DIM)


def accent_line(d, y, w=180):
    d.rounded_rectangle([(W - w) / 2, y, (W + w) / 2, y + 6], radius=3, fill=ACCENT)


# ---------------- 1. 封面 ----------------
def card1():
    img = gradient_bg()
    d = ImageDraw.Draw(img)
    badge(d, 'DeepSeek Harness 插件', 150)
    f1 = font(FONT_BD, 96)
    y = 300
    for line in ['AI 再也不会', '把我忘了']:
        h = center_text(d, line, f1, y, WHITE)
        y += h + 40
    accent_line(d, y + 30)
    draw_para(d, '按住键说话 · 它能看屏幕 · 数据全在本地', font(FONT_RG, 40), y + 90, DIM, max_w=900)
    # 底部装饰：钥匙帽
    kx, ky, kw, kh = 300, 900, 480, 150
    d.rounded_rectangle([kx, ky, kx + kw, ky + kh], radius=24, fill=(30, 44, 69), outline=ACCENT, width=4)
    fk = font(FONT_MONO, 66)
    s = 'Alt + V'
    tw = d.textlength(s, font=fk)
    d.text((kx + (kw - tw) / 2, ky + 38), s, font=fk, fill=WHITE)
    cap = '按住说话 · 松手就发'
    fc = font(FONT_RG, 34)
    cw = d.textlength(cap, font=fc)
    d.text(((W - cw) / 2, ky + kh + 34), cap, font=fc, fill=DIM)
    footer(d, 1, 6)
    return img


# ---------------- 2. 痛点 ----------------
def card2():
    img = gradient_bg()
    d = ImageDraw.Draw(img)
    badge(d, '你是不是也这样', 150, WARN)
    f = font(FONT_BD, 84)
    y = 360
    for line, color in [('换个会话', WHITE), ('它就把你忘了', WARN)]:
        h = center_text(d, line, f, y, color)
        y += h + 46
    draw_para(d, '每次都得重讲一遍项目背景、\n约定、踩过的坑', font(FONT_RG, 42), y + 120, DIM, max_w=800)
    footer(d, 2, 6)
    return img


# ---------------- 3. 按住说话 ----------------
def card3():
    img = gradient_bg()
    d = ImageDraw.Draw(img)
    badge(d, '功能一', 150, ACCENT2)
    f = font(FONT_BD, 76)
    center_text(d, '按住键，说话', f, 260, WHITE)
    center_text(d, '松开就发出去', f, 380, ACCENT)
    # 键帽
    kx, ky, kw, kh = 330, 560, 420, 140
    d.rounded_rectangle([kx, ky, kx + kw, ky + kh], radius=22, fill=(30, 44, 69), outline=ACCENT, width=4)
    fk = font(FONT_MONO, 60)
    s = 'Alt + V'
    tw = d.textlength(s, font=fk)
    d.text((kx + (kw - tw) / 2, ky + 36), s, font=fk, fill=WHITE)
    draw_para(d, '不用点输入框\n字幕直接浮在屏幕上，边说边出字', font(FONT_RG, 40), 790, DIM, max_w=860)
    footer(d, 3, 6)
    return img


# ---------------- 4. 看屏幕 ----------------
def card4():
    img = gradient_bg()
    d = ImageDraw.Draw(img)
    badge(d, '功能二', 150, ACCENT2)
    f = font(FONT_BD, 76)
    center_text(d, '它还能看你屏幕', f, 260, WHITE)
    # 取景框
    fx, fy, fw, fh = 190, 450, 700, 420
    d.rounded_rectangle([fx, fy, fx + fw, fy + fh], radius=18, fill=(16, 26, 43), outline=ACCENT, width=4)
    d.text((fx + 50, fy + 50), '现在是什么画面？', font=font(FONT_RG, 34), fill=DIM)
    center_text(d, '往左还是往右', font(FONT_BD, 62), 660, WHITE)
    draw_para(d, '打游戏卡关，问一句它就能答\n按住同一条热键，自动带截图', font(FONT_RG, 40), 940, DIM, max_w=860)
    footer(d, 4, 6)
    return img


# ---------------- 5. 本地与审计 ----------------
def card5():
    img = gradient_bg()
    d = ImageDraw.Draw(img)
    badge(d, '功能三', 150, ACCENT2)
    f = font(FONT_BD, 76)
    center_text(d, '数据全在你本机', f, 260, WHITE)
    items = [
        ('SQLite 存储', 'memory.db，随时能备份、能删'),
        ('哈希审计链', '每条写入都留痕，改过能发现'),
        ('S 级隔离', '凭证类内容永不进检索'),
    ]
    y = 470
    for title, sub in items:
        d.rounded_rectangle([120, y, W - 120, y + 200], radius=22, fill=(20, 32, 54))
        d.text((170, y + 40), title, font=font(FONT_BD, 46), fill=WHITE)
        d.text((170, y + 110), sub, font=font(FONT_RG, 34), fill=DIM)
        y += 240
    footer(d, 5, 6)
    return img


# ---------------- 6. 结尾 ----------------
def card6():
    img = gradient_bg()
    d = ImageDraw.Draw(img)
    badge(d, '开源免费', 150, ACCENT2)
    center_text(d, '装它只要一行', font(FONT_BD, 80), 300, WHITE)
    # 命令框
    d.rounded_rectangle([90, 470, W - 90, 640], radius=18, fill=(14, 22, 37), outline=ACCENT, width=3)
    d.text((130, 505), 'PS> dsh plugin add', font=font(FONT_MONO, 36), fill=ACCENT2)
    d.text((130, 565), '    dsh-sixlayer-memory', font=font(FONT_MONO, 36), fill=ACCENT2)
    draw_para(d, 'github.com/z9134/dsh-sixlayer-memory', font(FONT_RG, 34), 720, ACCENT, max_w=900)
    draw_para(d, 'Windows / macOS 都能跑\n装完说一句「体检补装」，语音模型它自己下',
              font(FONT_RG, 36), 840, DIM, max_w=860)
    footer(d, 6, 6)
    return img


cards = [card1, card2, card3, card4, card5, card6]
paths = []
for i, fn in enumerate(cards, 1):
    img = fn()
    p = os.path.join(OUT, f'xhs-{i}.jpg')
    img.save(p, quality=92, optimize=True)
    paths.append(p)
    print('生成', p, f'{os.path.getsize(p) / 1024:.0f} KB')

# 九宫格预览（3 列，缩略）
thumb_w, thumb_h = 360, 480
cols, rows = 3, 2
gap = 24
preview = Image.new('RGB', (cols * thumb_w + gap * (cols + 1), rows * thumb_h + gap * (rows + 1)), (8, 12, 20))
for idx, p in enumerate(paths):
    im = Image.open(p).resize((thumb_w, thumb_h), Image.LANCZOS)
    cx = gap + (idx % cols) * (thumb_w + gap)
    cy = gap + (idx // cols) * (thumb_h + gap)
    preview.paste(im, (cx, cy))
pv = os.path.join(OUT, 'xhs-preview.jpg')
preview.save(pv, quality=90)
print('预览', pv)
