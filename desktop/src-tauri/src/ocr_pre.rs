//! OCR 图像预处理管线与感知哈希（dHash）短时结果缓存。
//!
//! 纯 Rust 实现，零额外外部依赖，总耗时通常 < 5ms：
//! 1. 暗黑模式 / 深色 HUD 自动检测与反色（白底黑字显著提升本地 OCR 准确率）；
//! 2. 低对比度线性拉伸（改善游戏半透明字幕框与灰字）；
//! 3. 轻量 3×3 Unsharp Mask 边缘锐化；
//! 4. 四周背景色留白（Padding，避免贴边文字被检测框裁掉）；
//! 5. 64-bit dHash 内存 LRU 缓存，翻页回看或重复对话框 <1ms 命中。

use std::collections::VecDeque;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use crate::livecore::{self, OLine};

/// 预处理参数。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PreOpts {
    pub auto_invert: bool,
    pub contrast: bool,
    pub sharpen: bool,
    pub pad: usize,
    pub upscale_min: usize,
}

impl PreOpts {
    /// 按场景预设生成预处理参数。
    pub fn for_profile(profile: &str, mode: &str) -> Self {
        let p = match profile.trim() {
            "" | "auto" => match mode {
                "subtitle" => "game",
                "manga" => "manga",
                _ => "standard",
            },
            other => other,
        };
        match p {
            "off" => Self { auto_invert: false, contrast: false, sharpen: false, pad: 0, upscale_min: 0 },
            "game" | "subtitle" => Self { auto_invert: true, contrast: true, sharpen: true, pad: 12, upscale_min: 960 },
            "manga" => Self { auto_invert: false, contrast: true, sharpen: false, pad: 10, upscale_min: 1100 },
            _ => Self { auto_invert: true, contrast: false, sharpen: true, pad: 10, upscale_min: 1100 },
        }
    }

    pub fn is_noop(&self) -> bool {
        !self.auto_invert && !self.contrast && !self.sharpen && self.pad == 0 && self.upscale_min == 0
    }
}

/// 预处理结果及坐标逆映射参数。
#[derive(Debug, Clone)]
pub struct PreResult {
    pub bgra: Vec<u8>,
    pub w: usize,
    pub h: usize,
    pub scale: f32,
    pub pad: usize,
    pub inverted: bool,
}

impl PreResult {
    /// 把预处理图像上的识别框坐标映射回原始帧坐标。
    pub fn map_back(&self, line: OLine) -> OLine {
        let pad = self.pad as f32;
        let s = self.scale.max(0.01);
        let x = ((line.x - pad) / s).max(0.0);
        let y = ((line.y - pad) / s).max(0.0);
        let w = (line.w / s).max(1.0);
        let h = (line.h / s).max(1.0);
        OLine::new(&line.text, x, y, w, h)
    }
}

#[inline]
fn luma(b: u8, g: u8, r: u8) -> u8 {
    ((29u32 * u32::from(b) + 150u32 * u32::from(g) + 77u32 * u32::from(r)) >> 8) as u8
}

/// 采样画面亮度，判断是否为深色背景（如游戏深色 HUD、暗色终端/IDE）。
pub fn is_dark_background(bgra: &[u8], w: usize, h: usize) -> bool {
    if w == 0 || h == 0 || bgra.len() < w * h * 4 {
        return false;
    }
    let step_x = (w / 24).max(1);
    let step_y = (h / 24).max(1);
    let (mut sum, mut count, mut dark_px, mut bright_px) = (0u64, 0u64, 0u64, 0u64);
    for y in (0..h).step_by(step_y) {
        for x in (0..w).step_by(step_x) {
            let i = (y * w + x) * 4;
            let yv = luma(bgra[i], bgra[i + 1], bgra[i + 2]);
            sum += u64::from(yv);
            count += 1;
            if yv < 85 {
                dark_px += 1;
            } else if yv > 145 {
                bright_px += 1;
            }
        }
    }
    if count == 0 {
        return false;
    }
    let mean = sum / count;
    // 背景以深色为主（平均亮度 < 92 且超过一半采样点偏暗），同时存在可读浅色字迹
    mean < 92 && dark_px * 100 / count >= 55 && bright_px > 0
}

/// 翻转 RGB 通道（保留 Alpha = 255）。
pub fn invert_bgra(bgra: &mut [u8]) {
    for px in bgra.as_chunks_mut::<4>().0 {
        px[0] = 255 - px[0];
        px[1] = 255 - px[1];
        px[2] = 255 - px[2];
        px[3] = 255;
    }
}

/// 轻量线性对比度拉伸（按 2%..98% 亮度分位点展开，动态范围已足够宽时跳过）。
pub fn stretch_contrast(bgra: &mut [u8]) {
    let n = bgra.len() / 4;
    if n < 16 {
        return;
    }
    let mut hist = [0u32; 256];
    let step = (n / 4096).max(1);
    let mut sampled = 0u32;
    for i in (0..n).step_by(step) {
        let p = i * 4;
        hist[usize::from(luma(bgra[p], bgra[p + 1], bgra[p + 2]))] += 1;
        sampled += 1;
    }
    if sampled == 0 {
        return;
    }
    let lo_cut = sampled / 50;
    let hi_cut = sampled.saturating_sub(sampled / 50);
    let (mut acc, mut lo, mut hi) = (0u32, 0u8, 255u8);
    for (v, &c) in hist.iter().enumerate() {
        acc += c;
        if acc >= lo_cut {
            lo = v as u8;
            break;
        }
    }
    acc = 0;
    for (v, &c) in hist.iter().enumerate() {
        acc += c;
        if acc >= hi_cut {
            hi = v as u8;
            break;
        }
    }
    let span = hi.saturating_sub(lo);
    // 对比度已经充足或纯色图时跳过
    if !(18..=210).contains(&span) {
        return;
    }
    let scale = 255.0 / f32::from(span);
    for px in bgra.as_chunks_mut::<4>().0 {
        for ch in &mut px[..3] {
            let v = ((f32::from(*ch) - f32::from(lo)) * scale).clamp(0.0, 255.0);
            *ch = v as u8;
        }
    }
}

/// 轻量 3×3 Unsharp Mask 锐化（`amount` 推荐 0.35..0.6）。
pub fn unsharp_mask(bgra: &[u8], w: usize, h: usize, amount: f32) -> Vec<u8> {
    if w < 3 || h < 3 || bgra.len() < w * h * 4 {
        return bgra.to_vec();
    }
    let mut out = bgra.to_vec();
    for y in 1..h - 1 {
        for x in 1..w - 1 {
            let idx = (y * w + x) * 4;
            for c in 0..3 {
                let mut sum = 0i32;
                for dy in -1isize..=1 {
                    let row = (y as isize + dy) as usize * w;
                    for dx in -1isize..=1 {
                        let col = (x as isize + dx) as usize;
                        sum += i32::from(bgra[(row + col) * 4 + c]);
                    }
                }
                let blur = sum / 9;
                let orig = i32::from(bgra[idx + c]);
                let sharp = (orig as f32 + amount * (orig - blur) as f32).clamp(0.0, 255.0);
                out[idx + c] = sharp as u8;
            }
        }
    }
    out
}

/// 用边缘采样颜色在四周添加留白，防止贴边文字被检测器漏掉。
pub fn pad_bgra(bgra: &[u8], w: usize, h: usize, pad: usize) -> (Vec<u8>, usize, usize) {
    if pad == 0 || w == 0 || h == 0 || bgra.len() < w * h * 4 {
        return (bgra.to_vec(), w, h);
    }
    // 采样上边缘平均色作为留白底色
    let (mut sb, mut sg, mut sr, mut cnt) = (0u64, 0u64, 0u64, 0u64);
    let step = (w / 32).max(1);
    for x in (0..w).step_by(step) {
        let i = x * 4;
        sb += u64::from(bgra[i]);
        sg += u64::from(bgra[i + 1]);
        sr += u64::from(bgra[i + 2]);
        cnt += 1;
    }
    let fill = [sb.checked_div(cnt).unwrap_or(255) as u8, sg.checked_div(cnt).unwrap_or(255) as u8, sr.checked_div(cnt).unwrap_or(255) as u8, 255];
    let (nw, nh) = (w + pad * 2, h + pad * 2);
    let mut out = vec![0u8; nw * nh * 4];
    for px in out.as_chunks_mut::<4>().0 {
        px.copy_from_slice(&fill);
    }
    for y in 0..h {
        let src_off = y * w * 4;
        let dst_off = ((y + pad) * nw + pad) * 4;
        out[dst_off..dst_off + w * 4].copy_from_slice(&bgra[src_off..src_off + w * 4]);
    }
    (out, nw, nh)
}

/// 执行完整预处理管线。
pub fn preprocess(bgra: &[u8], w: usize, h: usize, opts: PreOpts) -> PreResult {
    if opts.is_noop() || w == 0 || h == 0 || bgra.len() < w * h * 4 {
        return PreResult { bgra: bgra.to_vec(), w, h, scale: 1.0, pad: 0, inverted: false };
    }
    let mut cur = bgra.to_vec();
    let mut cw = w;
    let mut ch = h;
    let mut inverted = false;
    if opts.auto_invert && is_dark_background(&cur, cw, ch) {
        invert_bgra(&mut cur);
        inverted = true;
    }
    if opts.contrast {
        stretch_contrast(&mut cur);
    }
    let mut scale = 1.0f32;
    if opts.upscale_min > 0 && cw.max(ch) < opts.upscale_min && cw.max(ch) <= 1200 {
        let (up, uw, uh) = livecore::upscale(&cur, cw, ch, 2);
        cur = up;
        cw = uw;
        ch = uh;
        scale = 2.0;
    }
    if opts.sharpen && cw * ch <= 2_400_000 {
        cur = unsharp_mask(&cur, cw, ch, 0.42);
    }
    let pad = opts.pad;
    if pad > 0 {
        let (padded, pw, ph) = pad_bgra(&cur, cw, ch, pad);
        cur = padded;
        cw = pw;
        ch = ph;
    }
    PreResult { bgra: cur, w: cw, h: ch, scale, pad, inverted }
}

/// 计算 64-bit 感知差异哈希（dHash：9×8 灰度网格相邻像素比较）。
pub fn dhash64(bgra: &[u8], w: usize, h: usize) -> u64 {
    if w == 0 || h == 0 || bgra.len() < w * h * 4 {
        return 0;
    }
    let mut grid = [0u8; 9 * 8];
    for gy in 0..8 {
        let sy = (gy * h + h / 2) / 8;
        let sy = sy.min(h - 1);
        for gx in 0..9 {
            let sx = (gx * w + w / 2) / 9;
            let sx = sx.min(w - 1);
            let i = (sy * w + sx) * 4;
            grid[gy * 9 + gx] = luma(bgra[i], bgra[i + 1], bgra[i + 2]);
        }
    }
    let mut hash = 0u64;
    let mut bit = 0u32;
    for gy in 0..8 {
        for gx in 0..8 {
            if grid[gy * 9 + gx] > grid[gy * 9 + gx + 1] {
                hash |= 1u64 << bit;
            }
            bit += 1;
        }
    }
    hash
}

/// 粗略评估本次本地 OCR 结果质量是否过低（用于决定是否触发云端/VLM 自动兜底）。
pub fn is_low_quality(lines: &[OLine]) -> bool {
    if lines.is_empty() {
        return true;
    }
    let mut total_chars = 0usize;
    let mut weird_chars = 0usize;
    let mut single_char_lines = 0usize;
    for l in lines {
        let t = l.text.trim();
        let n = t.chars().count();
        if n == 0 {
            continue;
        }
        total_chars += n;
        if n == 1 {
            single_char_lines += 1;
        }
        for c in t.chars() {
            if matches!(c, '\u{FFFD}' | '□' | '■') {
                weird_chars += 1;
            }
        }
    }
    if total_chars == 0 {
        return true;
    }
    if weird_chars * 100 / total_chars >= 20 {
        return true;
    }
    // 超过 5 行且 80% 以上都是孤立单字，常见于竖排/艺术字识别碎裂
    lines.len() >= 5 && single_char_lines * 100 / lines.len() >= 80
}

// ---------- 短时 LRU 缓存 ----------

struct CacheItem {
    sig: String,
    hash: u64,
    at: Instant,
    lines: Vec<OLine>,
}

const CACHE_CAP: usize = 64;
const CACHE_TTL: Duration = Duration::from_secs(20);

static CACHE: Mutex<VecDeque<CacheItem>> = Mutex::new(VecDeque::new());

pub fn cache_get(sig: &str, hash: u64) -> Option<Vec<OLine>> {
    let mut g = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    let now = Instant::now();
    g.retain(|it| now.duration_since(it.at) < CACHE_TTL);
    g.iter().find(|it| it.sig == sig && (it.hash ^ hash).count_ones() <= 2).map(|it| it.lines.clone())
}

pub fn cache_put(sig: String, hash: u64, lines: Vec<OLine>) {
    let mut g = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    if g.len() >= CACHE_CAP {
        g.pop_front();
    }
    g.push_back(CacheItem { sig, hash, at: Instant::now(), lines });
}

pub fn cache_clear() {
    let mut g = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    g.clear();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn solid_bgra(w: usize, h: usize, b: u8, g: u8, r: u8) -> Vec<u8> {
        let mut out = vec![0u8; w * h * 4];
        for px in out.as_chunks_mut::<4>().0 {
            px[0] = b;
            px[1] = g;
            px[2] = r;
            px[3] = 255;
        }
        out
    }

    #[test]
    fn dark_background_detection_and_invert() {
        let mut img = solid_bgra(64, 64, 18, 20, 22);
        // 画一条白色文字条，确保存在浅色前景
        for x in 10..50 {
            let i = (32 * 64 + x) * 4;
            img[i] = 240;
            img[i + 1] = 240;
            img[i + 2] = 240;
        }
        assert!(is_dark_background(&img, 64, 64));
        let res = preprocess(&img, 64, 64, PreOpts::for_profile("game", "standard"));
        assert!(res.inverted);
        assert_eq!(res.scale, 2.0);
        assert_eq!(res.pad, 12);
        assert_eq!(res.w, 64 * 2 + 24);
        let mapped = res.map_back(OLine::new("hello", 32.0, 42.0, 20.0, 10.0));
        assert!((mapped.x - 10.0).abs() < 0.01);
        assert!((mapped.y - 15.0).abs() < 0.01);
        assert!((mapped.w - 10.0).abs() < 0.01);
    }

    #[test]
    fn dhash_and_cache_work() {
        let mut a = solid_bgra(36, 32, 20, 20, 20);
        for y in 0..32 {
            for x in 0..18 {
                let i = (y * 36 + x) * 4;
                a[i] = 230;
                a[i + 1] = 230;
                a[i + 2] = 230;
            }
        }
        let h1 = dhash64(&a, 36, 32);
        assert_ne!(h1, 0);
        cache_clear();
        cache_put("test:en".into(), h1, vec![OLine::new("OK", 1.0, 2.0, 10.0, 8.0)]);
        // 翻转 1 bit 仍在汉明距离 <= 2 容差内
        let hit = cache_get("test:en", h1 ^ 1);
        assert_eq!(hit.unwrap()[0].text, "OK");
        cache_clear();
        assert!(cache_get("test:en", h1).is_none());
    }

    #[test]
    fn low_quality_heuristic_catches_fragmented_or_garbled() {
        assert!(is_low_quality(&[]));
        let garbled = vec![OLine::new("\u{FFFD}\u{FFFD}test", 0.0, 0.0, 20.0, 10.0)];
        assert!(is_low_quality(&garbled));
        let fragmented: Vec<OLine> = (0..6).map(|i| OLine::new("a", i as f32 * 10.0, 0.0, 8.0, 8.0)).collect();
        assert!(is_low_quality(&fragmented));
        let clean = vec![OLine::new("Hello World", 0.0, 0.0, 80.0, 16.0)];
        assert!(!is_low_quality(&clean));
    }
}
