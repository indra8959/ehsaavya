import QRCode from 'qrcode';
import {formatWhatsAppImport, parseWhatsAppExport} from './whatsapp-import.js';

export function mountChatBook(root, initial, onChange, assets) {
  const qrCodes = new Map();
  const qrSize = 230;
  const qrSuffix = /\s*\[qr:("(?:[^"\\]|\\.)*")(?:,(true|false)(?:,"([a-f0-9-]{36})")?)?(?:,(\d{1,3}))?\]\s*$/;
  const lifecycle = new AbortController();
  const field = id => root.querySelector('#' + id);
  let loaded = false;
  const bubbleColorInputs = ['leftColorStart', 'leftColorEnd', 'rightColor'];
  const inputs = ['left','right','date','time','start','messages','quote','fontChoice','replyNameFont','showTopDate','exportQuality','pageNumberFont','headerFont', ...bubbleColorInputs];
  const canvas = field('art');
  let ctx = canvas.getContext('2d');
  let exporting = false;
  const timeSuffix = /\s*\[time:\s*([^\[\]]+)\]\s*$/i;
  const replySuffix = /\s*\[reply:(null|\["[LR]","(?:[^"\\]|\\.)*"(?:,"status"(?:,"[0-9a-f-]{36}")?)?\])\]\s*$/;
  const reactionSuffix = /\s*\[reaction:("(?:[^"\\]|\\.)*")\]\s*$/;
  const reactions = {
    reactLike: '👍', reactLove: '❤️', reactLaugh: '😂',
    reactWow: '😮', reactSad: '😢', reactThanks: '🙏'
  };
  const photoMarker = /^\[Photos?: ([a-f0-9-]{36}(?:,[a-f0-9-]{36})*)\](?: \[caption:("(?:[^"\\]|\\.)*")\])?$/i;
  const photoLabel = '📷 Photo';
  const photos = new Map();
  let photoSelection;
  const fonts = {
    reference: '"Snell Roundhand", "Apple Chancery", "Segoe Script", cursive',
    niconne: 'Niconne, cursive',
    monomakh: 'Monomakh, serif',
    passionsConflict: '"Passions Conflict", cursive',
    chancery: '"Apple Chancery", "Segoe Script", cursive',
    georgia: 'Georgia, serif',
    palatino: 'Palatino, "Palatino Linotype", serif',
    arial: 'Arial, sans-serif',
    times: '"Times New Roman", serif'
  };
  const chosenFont = () => fonts[field('fontChoice').value] || fonts.reference;
  const replyNameFamily = () => fonts[field('replyNameFont').value] ||
    (field('fontChoice').value === 'reference' ? 'Georgia' : chosenFont());
  const headerFamily = () => fonts[field('headerFont').value] || chosenFont();
  const pageNumberFamily = () => fonts[field('pageNumberFont').value] || chosenFont();
  const embeddedFamilies = {
    Niconne: fonts.niconne,
    Monomakh: fonts.monomakh,
    'Passions Conflict': fonts.passionsConflict
  };
  const embeddedFontStyles = Object.values(embeddedFamilies);
  const pendingFonts = new Set(embeddedFontStyles);
  const selectedFonts = () => [chosenFont(), replyNameFamily(), pageNumberFamily(), headerFamily()];
  const fontIsLoading = () => selectedFonts().some(family => pendingFonts.has(family));
  const font = (size, family = chosenFont(), weight = '700') =>
    (embeddedFontStyles.includes(family) ? '400' : weight) + ' ' + size + 'px ' + family;
  let pages = [];
  let messages = [];
  let chatBlocks = [];
  let current = 0;
  let start = 55;
  const headerOverrides = new Set();
  const numberSides = new Map();
  const defaultNumberSide = initial?.pageNumberSide === 'left' ? 'left' : 'right';
  const isHeaderHidden = index => (index !== 0) !== headerOverrides.has(index);
  const numberSide = index => numberSides.get(index) ?? defaultNumberSide;

  const sidePrefix = /^[ \t]*([LR]):[ \t]*/i;
  const dateDirective = /^[ \t]*\/date[ \t]+(.+)$/i;

  try {
    const draft = initial;
    if (Array.isArray(draft?.headerOverrides)) {
      for (const index of draft.headerOverrides) {
        if (Number.isInteger(index) && index >= 0) headerOverrides.add(index);
      }
    } else if (Array.isArray(draft?.hiddenHeaders) && draft.hiddenHeaders.includes(0)) {
      headerOverrides.add(0);
    }
    for (const [index, side] of Object.entries(draft?.pageNumberSides ?? {})) {
      if (/^(0|[1-9][0-9]*)$/.test(index) && (side === 'left' || side === 'right')) {
        numberSides.set(Number(index), side);
      }
    }
    if (draft) for (const id of inputs) {
      if (id === 'quote' || id === 'showTopDate') field(id).checked = draft[id] ?? (id === 'quote');
      else if (typeof draft[id] === 'string') field(id).value = draft[id];
    }
    if (draft?.messageFormat !== 2 && typeof draft?.messages === 'string') {
      field('messages').value = migrateSingleLineMessages(draft.messages);
    }
  } catch {}

  function paint(text, x, y, style, color, spacing = 0, align = 'left', maxWidth) {
    ctx.font = style;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.letterSpacing = spacing + 'px';
    if (maxWidth === undefined) ctx.fillText(text, x, y);
    else ctx.fillText(text, x, y, maxWidth);
  }

  const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : null;
  function wrap(text, width, style, spacing) {
    ctx.font = style;
    ctx.letterSpacing = spacing + 'px';
    const lines = [];
    let line = '';
    for (const word of text.split(/\s+/)) {
      const joined = line ? line + ' ' + word : word;
      if (ctx.measureText(joined).width <= width) {
        line = joined;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      const letters = segmenter ? Array.from(segmenter.segment(word), item => item.segment) : Array.from(word);
      for (const letter of letters) {
        if (line && ctx.measureText(line + letter).width > width) {
          lines.push(line);
          line = '';
        }
        line += letter;
      }
    }
    if (line) lines.push(line);
    return lines;
  }

  function drawPhoto(photo, x, y) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, photo.width, photo.height, Math.min(14, photo.width / 2, photo.height / 2));
    ctx.clip();
    if (!photo.tiles) ctx.drawImage(photo.image, x, y, photo.width, photo.height);
    else {
      ctx.fillStyle = '#fff';
      ctx.fillRect(x, y, photo.width, photo.height);
      const tileWidth = 317;
      const tileHeight = 247;
      photo.tiles.forEach((image, index) => {
        const three = photo.tiles.length === 3;
        const tileX = x + (three ? (index ? 323 : 0) : (index % 2) * 323);
        const tileY = y + (three ? (index === 2 ? 253 : 0) : Math.floor(index / 2) * 253);
        const height = three && index === 0 ? 500 : tileHeight;
        if (image) {
          const scale = Math.max(tileWidth / image.width, height / image.height);
          const cropWidth = tileWidth / scale;
          const cropHeight = height / scale;
          ctx.drawImage(image, (image.width - cropWidth) / 2, (image.height - cropHeight) / 2,
            cropWidth, cropHeight, tileX, tileY, tileWidth, height);
        } else {
          ctx.fillStyle = '#dedede';
          ctx.fillRect(tileX, tileY, tileWidth, height);
        }
        if (index === 3 && photo.extra) {
          ctx.fillStyle = 'rgba(0, 0, 0, .55)';
          ctx.fillRect(tileX, tileY, tileWidth, height);
          paint('+' + photo.extra, tileX + tileWidth / 2, tileY + height / 2 + 21,
            font(62, 'Arial, sans-serif'), '#fff', 0, 'center', tileWidth - 30);
        }
      });
    }
    ctx.restore();
  }

  function parseAttachment(message) {
    if (!message.startsWith('[Attachment:') || !message.endsWith(']')) return null;
    try {
      const attachment = JSON.parse(message.slice('[Attachment:'.length, -1));
      if (['document', 'voice', 'video', 'audio-call', 'video-call', 'location', 'once-photo', 'once-video'].includes(attachment?.kind) &&
          typeof attachment.name === 'string' && typeof attachment.detail === 'string') return attachment;
    } catch {}
    return null;
  }

  function drawLocation(attachment, x, y, color) {
    const width = 536;
    const height = 240;
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.roundRect(0, 0, width, height, 15);
    ctx.clip();
    ctx.fillStyle = '#eae8df';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#d2e3cb';
    ctx.fillRect(24, 16, 119, 56);
    ctx.fillRect(353, 139, 156, 77);
    ctx.fillStyle = '#c5dbe5';
    ctx.beginPath();
    ctx.moveTo(450, 0);
    ctx.bezierCurveTo(415, 61, 491, 93, 522, 136);
    ctx.lineTo(536, 161);
    ctx.lineTo(536, 122);
    ctx.bezierCurveTo(486, 69, 466, 46, 479, 0);
    ctx.closePath();
    ctx.fill();

    const streets = [
      [[-10, 59], [182, 92], [338, 68], [557, 82]],
      [[-16, 172], [128, 148], [318, 174], [548, 153]],
      [[76, -12], [119, 117], [88, 246]],
      [[199, -8], [221, 70], [182, 161], [195, 252]],
      [[310, -12], [286, 89], [327, 155], [301, 252]],
      [[386, -10], [370, 104], [407, 185], [438, 249]],
      [[-5, 215], [198, 208], [346, 218], [541, 212]]
    ];
    ctx.lineJoin = 'round';
    for (const street of streets) {
      ctx.beginPath();
      ctx.moveTo(...street[0]);
      for (const point of street.slice(1)) ctx.lineTo(...point);
      ctx.strokeStyle = '#d7d4c9';
      ctx.lineWidth = 12;
      ctx.stroke();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 8;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(-10, 111);
    ctx.bezierCurveTo(173, 131, 330, 117, 546, 125);
    ctx.strokeStyle = '#ddca98';
    ctx.lineWidth = 17;
    ctx.stroke();
    ctx.strokeStyle = '#fff4ce';
    ctx.lineWidth = 13;
    ctx.stroke();
    const pinX = width / 2;
    const pinY = 99;
    ctx.fillStyle = '#b33e50';
    ctx.beginPath();
    ctx.arc(pinX, pinY, 24, Math.PI * 0.82, Math.PI * 2.18);
    ctx.lineTo(pinX, pinY + 43);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(pinX, pinY, 8, 0, 2 * Math.PI);
    ctx.fill();
    ctx.restore();

    paint(attachment.name, x, y + height + 39, font(30, 'system-ui, sans-serif'), color, 0, 'left', width);
    if (attachment.detail) {
      paint(attachment.detail, x, y + height + 72, font(23, 'system-ui, sans-serif', '400'),
        color, 0, 'left', width - 130);
    }
  }

  function drawVideo(attachment, x, y, color) {
    const width = 536;
    const height = 292;
    const thumbnail = photos.get(attachment.thumbnailId);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, 15);
    ctx.clip();
    ctx.fillStyle = '#343434';
    ctx.fillRect(x, y, width, height);
    if (thumbnail) ctx.drawImage(thumbnail, x, y, width, height);
    const centerX = x + width / 2;
    const centerY = y + height / 2;
    ctx.fillStyle = 'rgba(0, 0, 0, .68)';
    ctx.beginPath();
    ctx.arc(centerX, centerY, 41, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(centerX - 10, centerY - 17);
    ctx.lineTo(centerX - 10, centerY + 17);
    ctx.lineTo(centerX + 19, centerY);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(0, 0, 0, .72)';
    ctx.fillRect(x + 10, y + height - 44, 116, 34);
    paint(attachment.detail, x + 20, y + height - 20, font(24, 'system-ui, sans-serif'), '#fff', 0, 'left', 96);
    ctx.restore();
    paint(attachment.name, x, y + height + 35, font(24, 'system-ui, sans-serif', '400'), color, 0, 'left', width - 135);
  }

  function drawCall(attachment, x, y, color, right) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (attachment.kind === 'video-call') {
      ctx.roundRect(x + 13, y + 22, 30, 25, 5);
      ctx.moveTo(x + 43, y + 30);
      ctx.lineTo(x + 54, y + 23);
      ctx.lineTo(x + 54, y + 46);
      ctx.lineTo(x + 43, y + 39);
      ctx.stroke();
    } else {
      ctx.moveTo(x + 20, y + 16);
      ctx.quadraticCurveTo(x + 16, y + 17, x + 18, y + 26);
      ctx.quadraticCurveTo(x + 27, y + 47, x + 47, y + 51);
      ctx.quadraticCurveTo(x + 51, y + 51, x + 53, y + 45);
      ctx.lineTo(x + 44, y + 37);
      ctx.lineTo(x + 39, y + 41);
      ctx.quadraticCurveTo(x + 30, y + 36, x + 27, y + 28);
      ctx.lineTo(x + 31, y + 23);
      ctx.lineTo(x + 24, y + 15);
      ctx.closePath();
      ctx.stroke();
    }

    paint(attachment.name, x + 89, y + 29, font(30, 'system-ui, sans-serif'), color);
    const statusColor = attachment.detail === 'Missed' ? (right ? '#a52929' : '#ffabab') : color;
    paint(right ? '↗' : '↙', x + 89, y + 63, font(24, 'system-ui, sans-serif'), statusColor);
    const direction = right ? 'Outgoing' : 'Incoming';
    const detail = attachment.detail === 'Completed' && attachment.duration
      ? attachment.duration : attachment.detail;
    paint(direction + ' · ' + detail, x + 118, y + 62, font(22, 'system-ui, sans-serif', '400'), statusColor, 0, 'left', 385);
  }

  function isFileCard(attachment) {
    return attachment?.kind === 'document' || attachment?.kind === 'voice';
  }

  function drawAttachment(attachment, x, y, color, right, qrOverlay, plateHeight = 0) {
    if (plateHeight) y += Math.max(0, Math.round((plateHeight - 68) / 2));
    const textWidth = qrOverlay ? Math.min(440, 536 + Math.max(0, qrOverlay - 270) - qrOverlay - 107) : 440;
    ctx.save();
    ctx.fillStyle = right ? '#d8d8d8' : '#ffffff2e';
    ctx.beginPath();
    ctx.roundRect(x, y, 68, 68, 16);
    ctx.fill();
    ctx.fillStyle = color;
    if (attachment.kind === 'audio-call' || attachment.kind === 'video-call') {
      drawCall(attachment, x, y, color, right);
      ctx.restore();
      return;
    }
    if (attachment.kind.startsWith('once-')) {
      ctx.beginPath();
      ctx.arc(x + 34, y + 34, 23, 0, 2 * Math.PI);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      paint('1', x + 34, y + 43, font(27, 'system-ui, sans-serif'), color, 0, 'center');
      paint(attachment.kind === 'once-photo' ? 'Photo' : 'Video', x + 88, y + 29,
        font(30, 'system-ui, sans-serif'), color);
      paint('View once', x + 88, y + 60, font(22, 'system-ui, sans-serif', '400'), color);
      ctx.restore();
      return;
    }
    if (attachment.kind === 'document') {
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3;
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(x + 20, y + 14);
      ctx.lineTo(x + 38, y + 14);
      ctx.lineTo(x + 49, y + 25);
      ctx.lineTo(x + 49, y + 54);
      ctx.lineTo(x + 20, y + 54);
      ctx.closePath();
      ctx.moveTo(x + 38, y + 14);
      ctx.lineTo(x + 38, y + 25);
      ctx.lineTo(x + 49, y + 25);
      ctx.moveTo(x + 27, y + 35);
      ctx.lineTo(x + 42, y + 35);
      ctx.moveTo(x + 27, y + 43);
      ctx.lineTo(x + 42, y + 43);
      ctx.stroke();
      const name = Array.from(attachment.name);
      const filename = name.length > 44 ? name.slice(0, 32).join('') + '…' + name.slice(-10).join('') : attachment.name;
      paint(filename, x + 89, y + 29, font(30, 'system-ui, sans-serif'), color, 0, 'left', textWidth);
      paint(attachment.detail, x + 89, y + 61, font(22, 'system-ui, sans-serif', '400'), color, 0, 'left', textWidth);
      ctx.restore();
      return;
    }
    ctx.beginPath();
    ctx.moveTo(x + 27, y + 20);
    ctx.lineTo(x + 27, y + 48);
    ctx.lineTo(x + 48, y + 34);
    ctx.closePath();
    ctx.fill();
    const wave = [8, 14, 10, 21, 28, 17, 31, 39, 26, 13, 19, 32, 23, 14, 25, 36, 29, 18, 10, 20, 14, 7, 12, 8];
    for (const [index, height] of wave.entries()) {
      ctx.fillRect(x + 89 + index * (qrOverlay ? Math.min(15, (textWidth - 5) / (wave.length - 1)) : 15), y + 25 - height / 2, 5, height);
    }
    paint(attachment.detail, x + 89, y + 63, font(22, 'system-ui, sans-serif', '400'), color, 0, 'left', textWidth);
    ctx.restore();
  }

  function attachmentHeight(attachment, qrOverlay = 0) {
    if (attachment.kind === 'video') return 376;
    if (attachment.kind === 'location') return 366;
    if (isFileCard(attachment) && qrOverlay) return qrOverlay + 45;
    return qrOverlay ? Math.max(204, qrOverlay) + 64 : 139;
  }

  function bubbleTextColor(...colors) {
    const luminance = colors.reduce((sum, color) => {
      const channels = [1, 3, 5].map(index => {
        const value = parseInt(color.slice(index, index + 2), 16) / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return sum + channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
    }, 0) / colors.length;
    return luminance > 0.18 ? '#090909' : '#fff';
  }

  function safeQrUrl(value) {
    if (!value || value.length > 500) return '';
    try {
      const url = new URL(value);
      return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && url.href.length <= 500
        ? url.href : '';
    } catch {
      return '';
    }
  }

  function logoRadius(modules) {
    const center = (modules.size - 1) / 2;
    const maximum = Math.max(2, Math.floor(modules.size * .09));
    for (let radius = maximum; radius >= 2; radius -= 1) {
      let clear = true;
      for (let line = center - radius; line <= center + radius && clear; line += 1) {
        for (let column = center - radius; column <= center + radius; column += 1) {
          if (modules.isReserved(line, column)) {
            clear = false;
            break;
          }
        }
      }
      if (clear) return radius;
    }
    return 0;
  }

  function qrModules(url, withLogo = false) {
    const key = withLogo ? 'logo:' + url : url;
    if (!qrCodes.has(key)) {
      if (qrCodes.size >= 100) qrCodes.clear();
      const original = QRCode.create(url, { errorCorrectionLevel: 'H' });
      let modules = original.modules;
      if (withLogo && !logoRadius(modules)) {
        for (let version = original.version + 1; version <= Math.min(40, original.version + 10); version += 1) {
          const candidate = QRCode.create(url, { errorCorrectionLevel: 'H', version }).modules;
          if (logoRadius(candidate)) {
            modules = candidate;
            break;
          }
        }
      }
      qrCodes.set(key, modules);
    }
    return qrCodes.get(key);
  }

  function paintAttachmentQr(row, anchorX, y, maxSize = qrSize, align = 'center', plateColor) {
    const modules = qrModules(row.qrUrl, row.qrLogo ?? (row.side === 'R'));
    const unit = Math.floor(maxSize / modules.size);
    const size = modules.size * unit;
    const x = Math.round(anchorX - (align === 'right' ? size : size / 2));
    const background = plateColor || (row.side === 'L' ? field('leftColorStart').value : '#fff');
    const ink = row.side === 'L' ? '#fff' : '#000';
    const corners = [[0, 0], [modules.size - 7, 0], [0, modules.size - 7]];
    ctx.fillStyle = background;
    ctx.fillRect(x, y, size, size);
    ctx.fillStyle = ink;
    for (let line = 0; line < modules.size; line += 1) {
      for (let column = 0; column < modules.size; column += 1) {
        if (!modules.get(line, column) || corners.some(([cx, cy]) =>
          column >= cx && column < cx + 7 && line >= cy && line < cy + 7)) continue;
        if (modules.isReserved(line, column)) {
          ctx.fillRect(x + column * unit, y + line * unit, unit, unit);
        } else {
          ctx.beginPath();
          ctx.arc(x + (column + .5) * unit, y + (line + .5) * unit, .41 * unit, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    for (const [cx, cy] of corners) {
      for (const [inset, radius, color] of [[0, 1.8, ink], [1, 1.05, background], [2, .4, ink]]) {
        const width = (7 - 2 * inset) * unit;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.roundRect(x + (cx + inset) * unit, y + (cy + inset) * unit, width, width, radius * unit);
        ctx.fill();
      }
    }

    if (!(row.qrLogo ?? (row.side === 'R'))) return;

    const radius = logoRadius(modules);
    if (!radius) return;
    const cx = x + size / 2;
    const cy = y + size / 2;
    const logo = row.qrLogoId && photos.get(row.qrLogoId);
    for (const [r, color] of [[radius + .5, background], [radius, logo ? '#fff' : '#ff8a18']]) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(cx, cy, r * unit, 0, Math.PI * 2);
      ctx.fill();
    }
    if (logo) {
      const size = radius * unit * 1.45;
      const scale = size / Math.max(logo.width, logo.height);
      const width = logo.width * scale;
      const height = logo.height * scale;
      ctx.drawImage(logo, cx - width / 2, cy - height / 2, width, height);
      return;
    }
    const tip = radius * unit * .65;
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(cx, cy - tip);
    ctx.quadraticCurveTo(cx, cy, cx + tip, cy);
    ctx.quadraticCurveTo(cx, cy, cx, cy + tip);
    ctx.quadraticCurveTo(cx, cy, cx - tip, cy);
    ctx.quadraticCurveTo(cx, cy, cx, cy - tip);
    ctx.fill();
  }

  function paintQrCorner(row, right, bottom) {
    const modules = qrModules(row.qrUrl, row.qrLogo ?? (row.side === 'R')).size;
    const size = modules * Math.floor(row.qrOverlay / modules);
    paintAttachmentQr(row, right - 12, bottom - size - 12, row.qrOverlay, 'right');
  }

  function qrPlateDimensions(row) {
    const modules = qrModules(row.qrUrl, row.qrLogo ?? (row.side === 'R')).size;
    const unit = Math.floor(row.qrOverlay / (modules + 6));
    const symbolSize = modules * unit;
    const inset = 3 * unit;
    return { symbolSize, inset, plate: symbolSize + 2 * inset };
  }

  function paintMediaQr(row, right, bottom, bubbleFill) {
    const { symbolSize, inset, plate } = qrPlateDimensions(row);
    const background = row.side === 'L' ? bubbleFill : '#eaeaea';
    ctx.fillStyle = background;
    ctx.beginPath();
    ctx.roundRect(right - plate, bottom - plate, plate, plate, [Math.round(plate * .13), 0, 0, 0]);
    ctx.fill();
    paintAttachmentQr(row, right - inset, bottom - plate + inset, symbolSize, 'right', background);
  }

  function bubble(row, y) {
    const right = row.side === 'R';
    const background = field(right ? 'rightColor' : 'leftColorStart').value;
    const gradientEnd = field('leftColorEnd').value;
    const color = right ? bubbleTextColor(background) : bubbleTextColor(background, gradientEnd);
    const textFont = font(39);
    ctx.font = textFont;
    ctx.letterSpacing = '3px';
    const textWidth = Math.max(...row.lines.map(line => ctx.measureText(line).width));
    ctx.font = font(27);
    ctx.letterSpacing = '2px';
    const timeWidth = row.time ? ctx.measureText(row.time).width : 0;
    const width = Math.min(1030, Math.max(right ? 252 : row.lines.join('').length > 4 ? 444 : 268, textWidth + (timeWidth ? timeWidth + 92 : 80), row.quote ? 497 : 0, row.photo ? row.photo.width + 84 : 0, row.photo && row.lines[0] ? 620 : 0, row.attachment ? 620 : 0,
      row.qrUrl && !row.qrOverlay ? row.qrRenderSize + 40 : 0,
      row.attachment && row.qrOverlay > 270 ? row.qrOverlay + 350 : 0));
    const x = right ? 1346 - width : 154;
    const end = x + width;
    const bottom = y + row.height;
    ctx.strokeStyle = right ? '#a1a1a1' : '#101010';
    ctx.lineWidth = 1.15;
    if (right) ctx.fillStyle = background;
    else {
      const gradient = ctx.createLinearGradient(x, y, end, y + 40);
      gradient.addColorStop(0, background);
      gradient.addColorStop(1, gradientEnd);
      ctx.fillStyle = gradient;
    }
    ctx.beginPath();
    ctx.moveTo(x + 28, y);
    ctx.lineTo(end - 28, y);
    ctx.quadraticCurveTo(end, y, end, y + 28);
    if (right) {
      ctx.lineTo(end, bottom - 34);
      ctx.quadraticCurveTo(end, bottom - 6, end + 20, bottom + 8);
      ctx.quadraticCurveTo(end + 1, bottom + 7, end - 13, bottom - 4);
      ctx.quadraticCurveTo(end - 19, bottom, end - 28, bottom);
      ctx.lineTo(x + 28, bottom);
      ctx.quadraticCurveTo(x, bottom, x, bottom - 28);
    } else {
      ctx.lineTo(end, bottom - 28);
      ctx.quadraticCurveTo(end, bottom, end - 28, bottom);
      ctx.lineTo(x + 28, bottom);
      ctx.quadraticCurveTo(x + 21, bottom, x + 14, bottom - 4);
      ctx.quadraticCurveTo(x, bottom + 7, x - 20, bottom + 8);
      ctx.quadraticCurveTo(x, bottom - 5, x, bottom - 34);
    }
    ctx.lineTo(x, y + 28);
    ctx.quadraticCurveTo(x, y, x + 28, y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    const bubbleFill = ctx.fillStyle;
    const inset = x + 42;
    const offset = row.quote ? 116 : 0;
    const fileCardShift = isFileCard(row.attachment) && row.qrUrl ? -13 : 0;
    if (row.statusReply) {
      const preview = photos.get(row.statusPhotoId);
      const cardX = x + 18;
      const cardWidth = width - 36;
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(cardX, y + 13, cardWidth, 101, 15);
      ctx.clip();
      ctx.fillStyle = color === '#fff' ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.075)';
      ctx.fillRect(cardX, y + 13, cardWidth, 101);
      ctx.fillStyle = color === '#fff' ? '#80e0c5' : '#087b67';
      ctx.fillRect(cardX, y + 13, 7, 101);
      const quoteWidth = cardWidth - (preview ? 140 : 48);
      paint(row.speaker ? row.speaker + ' · Status' : 'Status', cardX + 24, y + 50,
        font(25, replyNameFamily(), '400'), ctx.fillStyle, 0, 'left', quoteWidth);
      paint(row.quote, cardX + 24, y + 91, font(29), color, 0, 'left', quoteWidth);
      if (preview) {
        const crop = Math.min(preview.width, preview.height);
        ctx.drawImage(preview, (preview.width - crop) / 2, (preview.height - crop) / 2,
          crop, crop, end - 115, y + 13, 97, 101);
      }
      ctx.restore();
    } else if (row.quote) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(x + 40, y + 13);
      ctx.quadraticCurveTo(x + 28, y + 17, x + 28, y + 34);
      ctx.lineTo(x + 28, y + 103);
      ctx.quadraticCurveTo(x + 28, y + 120, x + 40, y + 125);
      ctx.quadraticCurveTo(x + 20, y + 122, x + 20, y + 104);
      ctx.lineTo(x + 20, y + 34);
      ctx.quadraticCurveTo(x + 20, y + 15, x + 40, y + 13);
      ctx.fill();
      paint(row.speaker, x + 63, y + 53, font(24, replyNameFamily(), '400'), color, 0, 'left', width - 90);
      paint(row.quote, x + 74, y + 96, font(32), color, 2, 'left', width - 108);
    }
    if (row.photo) {
      const photoX = x + (width - row.photo.width) / 2;
      const photoY = y + offset + 20;
      drawPhoto(row.photo, photoX, photoY);
      if (row.qrOverlay) paintMediaQr(row, photoX + row.photo.width, photoY + row.photo.height, bubbleFill);
      row.lines.forEach((line, index) => paint(line, inset,
        photoY + row.photo.height + 53 + index * 49, textFont, color, 3));
    } else if (row.attachment?.kind === 'location') {
      drawLocation(row.attachment, inset, y + offset + 20, color);
    } else if (row.attachment?.kind === 'video') {
      drawVideo(row.attachment, inset, y + offset + 20, color);
      if (row.qrOverlay) paintMediaQr(row, inset + 536, y + offset + 312, bubbleFill);
    } else if (row.attachment) {
      const filePlate = isFileCard(row.attachment) && row.qrOverlay ? qrPlateDimensions(row).plate : 0;
      const attachmentTop = y + offset + 23 + fileCardShift;
      drawAttachment(row.attachment, inset, attachmentTop, color, right, row.qrOverlay, filePlate);
      if (row.qrOverlay) {
        const qrRight = inset + 536 + Math.max(0, row.qrOverlay - 270);
        const qrBottom = y + offset + Math.max(204, row.qrOverlay) + 35 + fileCardShift;
        if (filePlate) paintMediaQr(row, qrRight, attachmentTop + filePlate, bubbleFill);
        else paintQrCorner(row, qrRight, qrBottom);
      }
    } else row.lines.forEach((line, index) => paint(line, inset, y + offset + 57 + index * 49, textFont, color, 3));
    if (row.attachment) {
      row.lines.forEach((line, index) => paint(line, inset,
        y + offset + attachmentHeight(row.attachment, row.qrOverlay) + 13 + fileCardShift + index * 49, textFont, color, 3));
    }
    const qrBelow = row.qrUrl && !row.qrOverlay;
    const qrSpace = qrBelow ? row.qrRenderSize + 32 : 0;
    if (qrBelow) paintAttachmentQr(row, x + width / 2, bottom - qrSpace + 12, row.qrRenderSize);
    if (row.time) paint(row.time, end - 20, bottom - 21 - qrSpace, font(27), color, 2, 'right', 180);
    if (row.reaction) {
      const badgeX = right ? end - 108 : x + 42;
      const badgeY = bottom - 16;
      ctx.beginPath();
      ctx.roundRect(badgeX, badgeY, 66, 47, 23);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#bbb';
      ctx.stroke();
      paint(row.reaction, badgeX + 33, badgeY + 32,
        font(29, '"Apple Color Emoji", "Segoe UI Emoji", sans-serif', '400'), '#111', 0, 'center', 48);
    }
  }

  function renderPage() {
    ctx.fillStyle = '#fdfdfd';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const headerHidden = isHeaderHidden(current);
    if (!headerHidden) {
      ctx.fillStyle = '#d7d7d7';
      ctx.beginPath();
      ctx.arc(744, 217, 68, 0, 2 * Math.PI);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(773, 239, 47.5, 0, 2 * Math.PI);
      ctx.fill();
      ctx.strokeStyle = '#fdfdfd';
      ctx.lineWidth = 5;
      ctx.stroke();
      paint(field('left').value + ' & ' + field('right').value, 750, 377, font(72, headerFamily(), '400'), '#050505', 5, 'center', 1180);
      ctx.fillStyle = '#050505';
      ctx.fillRect(416, 423, 294, 2);
      ctx.fillRect(789, 423, 294, 2);
      paint('💗', 750, 438, font(41, 'sans-serif', '400'), '#d13e81', 0, 'center');
    }
    const page = pages[current];
    if (page.date) paint(page.date, 750, headerHidden ? 174 : 555, font(32), '#999', 3, 'center', 1100);
    for (const row of page.rows) {
      if (row.date) paint(row.date, 750, row.y + 54, font(32), '#999', 3, 'center', 1100);
      else bubble(row, row.y);
    }
    ctx.fillStyle = '#000';
    const numberBoxWidth = 218;
    const numberBoxX = numberSide(current) === 'left' ? 174 : 1108;
    ctx.fillRect(numberBoxX, 2139, numberBoxWidth, 67);
    paint(String(start + current), numberBoxX + numberBoxWidth / 2, 2182, font(37, pageNumberFamily()), '#fff', 0, 'center');
  }

  function syncSaveButton() {
    field('save').disabled = exporting || fontIsLoading();
  }

  function draw() {
    renderPage();
    syncSaveButton();
    const headerHidden = isHeaderHidden(current);
    field('pageNumberSide').value = numberSide(current);
    field('pageLabel').textContent = (current + 1) + ' / ' + pages.length;
    const jump = field('pageJump');
    jump.min = start;
    jump.max = start + pages.length - 1;
    jump.value = start + current;
    field('header').textContent = headerHidden ? 'Is page ka header dikhayein' : 'Is page ka header hatayein';
    field('prev').disabled = current === 0;
    field('next').disabled = current + 1 === pages.length;
  }

  function migrateSingleLineMessages(text) {
    let nextSide = 'L';
    return text.split(/\r?\n/).map(raw => {
      const line = raw.trim();
      if (!line || dateDirective.test(line)) return raw;
      const prefix = line.match(sidePrefix);
      if (prefix && !line.slice(prefix[0].length).trim()) return raw;
      const side = prefix ? prefix[1].toUpperCase() : nextSide;
      nextSide = side === 'L' ? 'R' : 'L';
      return prefix ? raw : side + ': ' + raw;
    }).join('\n');
  }

  function splitChatBlocks(text) {
    const blocks = [];
    let currentBlock;
    let start = 0;
    for (const raw of text.split('\n')) {
      const line = raw.replace(/\r$/, '');
      const prefix = line.match(sidePrefix);
      const date = line.match(dateDirective)?.[1].trim();
      if (!currentBlock || prefix || date || currentBlock.date) {
        currentBlock = {start, end: start + raw.length, side: prefix?.[1].toUpperCase() || 'L', date};
        blocks.push(currentBlock);
      } else {
        currentBlock.end = start + raw.length;
      }
      start += raw.length + 1;
    }
    return blocks;
  }

  function wrapMessage(text, width) {
    return text.split(/\r?\n/).flatMap(line => line.trim() ? wrap(line.trim(), width, font(39), 3) : ['']);
  }

  function update(followLatest = false, persist = true) {
    if (lifecycle.signal.aborted) return;
    const oldCount = pages.length;
    const wasOnLast = current === oldCount - 1;
    start = Math.max(1, Math.min(99999, Math.floor(Number(field('start').value) || 1)));
    let date = field('date').value.trim();
    const showTopDate = field('showTopDate').checked;
    let page = {date: showTopDate ? date : '', rows: []};
    pages = [page];
    const contentTop = (pageIndex = pages.length - 1) => isHeaderHidden(pageIndex) ? (showTopDate && date ? 265 : 149) : 646;
    let y = contentTop();
    let previous;
    function newPage() {
      page = {date: showTopDate ? date : '', rows: []};
      pages.push(page);
      y = contentTop();
    }
    messages = [];
    const text = field('messages').value;
    chatBlocks = splitChatBlocks(text);
    for (const [lineIndex, block] of chatBlocks.entries()) {
      const {side} = block;
      if (block.date) {
        date = block.date;
        previous = undefined;
        if (showTopDate && !page.rows.length) {
          page.date = date;
          y = contentTop();
        } else {
          if (y + 110 > 2040) {
            newPage();
            if (showTopDate) continue;
          }
          page.rows.push({date, y});
          y += 110;
        }
        continue;
      }
      const raw = text.slice(block.start, block.end).replace(sidePrefix, '');
      const {body, reply, timeTag, reaction, qrUrl, qrLogo, qrLogoId, qrWidth} = messageParts(raw);
      const message = body.trim();
      if (!message) continue;
      const firstBreak = message.indexOf('\n');
      const firstLine = firstBreak === -1 ? message : message.slice(0, firstBreak);
      const continuation = firstBreak === -1 ? '' : message.slice(firstBreak + 1).trim();
      const photoMatch = firstLine.trim().match(photoMarker);
      const photoIds = photoMatch?.[1].split(',') ?? [];
      let caption = '';
      if (photoMatch?.[2]) {
        try { caption = JSON.parse(photoMatch[2]).trim(); } catch {}
      }
      const tiles = photoIds.slice(0, 4).map(id => photos.get(id));
      const photo = photoIds.length > 1
        ? {width: 640, height: tiles.length === 2 ? 247 : 500, tiles, extra: photoIds.length > 4 ? photoIds.length - 3 : 0}
        : (tiles[0] ? displayPhoto(tiles[0]) : undefined);
      if (photoMatch && continuation) caption = [caption, continuation].filter(Boolean).join('\n');
      const attachment = parseAttachment(firstLine.trim());
      const attachmentLabel = attachment?.kind === 'document' ? 'Document · ' + attachment.name
        : attachment?.kind === 'video' ? 'Video · ' + attachment.name
          : attachment?.kind === 'location' ? 'Location · ' + attachment.name
            : attachment?.kind.endsWith('-call') || attachment?.kind.startsWith('once-') ? attachment.name : 'Voice message';
      let chatText = attachment ? attachmentLabel : photoIds.length > 1 ? photoLabel + ' × ' + photoIds.length : photoIds.length ? photoLabel : message;
      if (attachment && continuation) chatText += ' · ' + continuation.replace(/\s+/g, ' ');
      chatText = chatText.replace(/\s+/g, ' ');
      if (caption) chatText += ' · ' + caption.replace(/\s+/g, ' ');
      const canAddQr = Boolean(photoMatch || ['video', 'voice', 'document'].includes(attachment?.kind));
      messages.push({lineIndex, side, canAddQr, qrUrl, qrLogo, qrLogoId, qrWidth, message: chatText, reply, reaction, photoIds, caption, thumbnailId: attachment?.thumbnailId});
      const autoQuote = side === 'R' && previous?.side === 'L' && /[\p{L}\p{N}]/u.test(previous.message) && field('quote').checked;
      const quoted = reply === undefined
        ? (autoQuote ? [previous.side, previous.message] : null)
        : reply;
      const quote = quoted?.[1] || '';
      const speaker = quoted ? field(quoted[0] === 'L' ? 'left' : 'right').value : '';
      const time = (timeTag?.[1] ?? field('time').value).trim();
      const captionLines = caption ? wrapMessage(caption, 530) : [];
      const lines = attachment
        ? (continuation ? wrapMessage(continuation, 530) : [''])
        : photo
          ? (captionLines.length ? captionLines : [''])
        : photoIds.length
          ? [photoLabel + ' unavailable', ...captionLines]
          : wrapMessage(message, time ? 785 : 945);
      for (let index = 0; index < lines.length;) {
        const reply = index === 0 ? quote : '';
        const rowPhoto = index === 0 ? photo : undefined;
        const rowAttachment = index === 0 ? attachment : undefined;
        const rowReaction = index === 0 ? reaction : '';
        const rowQr = index === 0 && canAddQr ? qrUrl : '';
        const moduleCount = rowQr ? qrModules(rowQr, qrLogo ?? (side === 'R')).size : 0;
        const qrRenderSize = Math.max(qrWidth || qrSize, moduleCount * 2);
        const photoEdge = rowPhoto ? Math.min(rowPhoto.width, rowPhoto.height) : 0;
        const overlayLimit = !rowQr ? 0 : rowPhoto
          ? (qrWidth ? Math.min(400, Math.max(0, photoEdge - 24)) : Math.min(270, Math.floor(photoEdge * 0.46)))
          : rowAttachment ? (rowAttachment.kind === 'video' ? 204 : 400) : 0;
        const usesQrPlate = rowPhoto || rowAttachment?.kind === 'video' || isFileCard(rowAttachment);
        const minimumOverlay = (moduleCount + (usesQrPlate ? 6 : 0)) * 2;
        const qrOverlay = overlayLimit && overlayLimit >= minimumOverlay
          ? Math.min(overlayLimit, Math.max(minimumOverlay, qrWidth || (rowPhoto ? 270 : 204)))
          : 0;
        const qrBelow = rowQr && !qrOverlay;
        const attachmentPadding = rowAttachment ? attachmentHeight(rowAttachment, qrOverlay) : 0;
        const reactionSpace = rowReaction ? 32 : 0;
        const photoPadding = captionLines.length ? (time ? 117 : 98) : (time ? 68 : 40);
        const base = (rowPhoto ? rowPhoto.height + photoPadding : attachmentPadding ? attachmentPadding + (continuation ? 49 : 0) : 96) + (reply ? 116 : 0) + (qrBelow ? qrRenderSize + 32 : 0);
        const needed = base + (lines.length - index - 1) * 49 + reactionSpace;
        const canMoveWholeBubble = index === 0 && page.rows.length && y + needed > 2040 &&
          contentTop(pages.length) + needed <= 2040;
        if (canMoveWholeBubble || y + base + reactionSpace > 2040) newPage();
        const capacity = 1 + Math.floor((2040 - y - base - reactionSpace) / 49);
        const chunk = lines.slice(index, index + capacity);
        index += chunk.length;
        const height = base + (chunk.length - 1) * 49;
        page.rows.push({lineIndex, side, lines: chunk, quote: reply, statusReply: Boolean(reply && quoted?.[2] === 'status'), statusPhotoId: quoted?.[3], speaker, time, height, y, photo: rowPhoto, photoIds: rowPhoto ? photoIds : [], attachment: rowAttachment, reaction: rowReaction, qrUrl: rowQr, qrLogo, qrLogoId, qrOverlay, qrRenderSize});
        y += height + 19 + reactionSpace;
      }
      previous = {side, message: chatText};
    }
    current = followLatest && wasOnLast && pages.length > oldCount ? pages.length - 1 : Math.min(current, pages.length - 1);
    draw();
    if (persist) saveDraft();
    syncMessageControls();
  }

  function saveDraft() {
    const draft = Object.fromEntries(inputs.map(id => [
      id, id === 'quote' || id === 'showTopDate' ? field(id).checked : field(id).value
    ]));
    draft.messageFormat = 2;
    draft.headerOverrides = [...headerOverrides];
    draft.pageNumberSide = defaultNumberSide;
    draft.pageNumberSides = Object.fromEntries(numberSides);
    if (loaded && !lifecycle.signal.aborted) {
      const savedPages = pages.map(({ date, rows }, index) => ({
        number: start + index, date, headerHidden: isHeaderHidden(index), pageNumberSide: numberSide(index),
        rows: rows.map(({ photo, lineIndex, ...row }) => ({
        ...row, ...(photo ? { photo: { width: photo.width, height: photo.height } } : {}),
      })),
      }));
      onChange({ draft, pages: savedPages });
    }
  }

  function selectedLine() {
    const editor = field('messages');
    const cursor = editor.selectionStart;
    const lineIndex = chatBlocks.findIndex(block => cursor >= block.start && cursor <= block.end);
    const {start = cursor, end = cursor} = chatBlocks[lineIndex] || {};
    return {editor, start, end, line: editor.value.slice(start, end), lineIndex};
  }

  function editMessageLine(replace) {
    const {editor, start, end, line} = selectedLine();
    if (/^\s*\/date(?:\s|$)/i.test(line)) {
      editor.focus();
      return;
    }
    editor.setRangeText(replace(line), start, end, 'end');
    editor.focus();
    update(true);
  }

  function setMessageSide(side) {
    editMessageLine(line => {
      return side + ': ' + line.replace(sidePrefix, '');
    });
  }

  function messageParts(text) {
    const lines = text.split(/\r?\n/);
    const parts = {body: '', reply: undefined, reaction: '', timeTag: undefined, qrUrl: ''};
    parts.body = lines.map(line => {
      const parsed = lineMetadata(line);
      if (parsed.reply !== undefined) parts.reply = parsed.reply;
      if (parsed.reaction) parts.reaction = parsed.reaction;
      if (parsed.timeTag) parts.timeTag = parsed.timeTag;
      if (parsed.qrUrl) {
        parts.qrUrl = parsed.qrUrl;
        parts.qrLogo = parsed.qrLogo;
        parts.qrLogoId = parsed.qrLogoId;
        parts.qrWidth = parsed.qrWidth;
      }
      return parsed.body;
    }).join('\n').trimEnd();
    return parts;
  }

  function lineMetadata(line) {
    const timeTag = line.match(timeSuffix);
    const withoutTime = timeTag ? line.slice(0, timeTag.index).trimEnd() : line.trimEnd();
    const reactionTag = withoutTime.match(reactionSuffix);
    const parts = {body: withoutTime, reply: undefined, reaction: '', timeTag};
    if (reactionTag) {
      try {
        const emoji = JSON.parse(reactionTag[1]);
        if (Object.values(reactions).includes(emoji)) {
          parts.reaction = emoji;
          parts.body = withoutTime.slice(0, reactionTag.index).trimEnd();
        }
      } catch {}
    }
    const replyTag = parts.body.match(replySuffix);
    if (replyTag) {
      try {
        parts.reply = JSON.parse(replyTag[1]);
        parts.body = parts.body.slice(0, replyTag.index).trimEnd();
      } catch {}
    }
    const qrTag = parts.body.match(qrSuffix);
    if (qrTag) {
      try {
        parts.qrUrl = safeQrUrl(JSON.parse(qrTag[1]));
        if (qrTag[2]) parts.qrLogo = qrTag[2] === 'true';
        if (qrTag[3]) parts.qrLogoId = qrTag[3];
        if (Number(qrTag[4]) >= 100 && Number(qrTag[4]) <= 400) parts.qrWidth = Number(qrTag[4]);
      } catch {}
      parts.body = parts.body.slice(0, qrTag.index).trimEnd();
    }
    return parts;
  }

  function messageLine({body, reply, reaction, timeTag, qrUrl, qrLogo, qrLogoId, qrWidth}) {
    const replyTag = reply === undefined ? '' : ' [reply:' + JSON.stringify(reply) + ']';
    const reactionTag = reaction ? ' [reaction:' + JSON.stringify(reaction) + ']' : '';
    const qrTag = qrUrl ? ' [qr:' + JSON.stringify(qrUrl) + (qrLogo === undefined ? '' : ',' + qrLogo + (qrLogoId ? ',' + JSON.stringify(qrLogoId) : '')) + (qrWidth ? ',' + qrWidth : '') + ']' : '';
    return body + qrTag + replyTag + reactionTag + (timeTag?.[0] || '');
  }

  function syncMessageControls() {
    const {line, lineIndex} = selectedLine();
    const message = messages.find(item => item.lineIndex === lineIndex);
    field('attachmentQr').disabled = !message?.canAddQr;
    field('attachmentQrUrl').value = message?.canAddQr ? message.qrUrl : '';
    field('attachmentQrUrl').setCustomValidity('');
    field('attachmentQrSize').value = message?.qrWidth || '';
    field('attachmentQrLogo').checked = message?.qrLogo ?? (message?.side === 'R' && Boolean(message?.qrUrl));
    field('removeAttachmentQr').disabled = !message?.qrUrl;
    field('removeAttachmentQrImage').disabled = !message?.qrLogoId;
    field('attachmentQrImageStatus').textContent = message?.qrLogoId ? 'Custom center logo saved.' : '';
    field('reactionControls').disabled = !message;
    field('clearReaction').disabled = !message?.reaction;
    for (const [id, emoji] of Object.entries(reactions)) {
      field(id).setAttribute('aria-pressed', String(message?.reaction === emoji));
    }
    field('captionControls').hidden = !message?.photoIds.length;
    field('photoCaption').value = message?.caption || '';
    const {timeTag} = messageParts(line);
    field('messageTime').value = message ? timeTag?.[1].trim() || '' : '';
    field('messageTime').disabled = !message;
    field('applyTime').disabled = !message;
    field('resetTime').disabled = !message || !timeTag;

    const select = field('replyTo');
    const options = [new Option('Auto reply', 'auto'), new Option('Bina quote', 'null')];
    if (message) {
      const seen = new Set();
      for (const item of messages) {
        if (item.lineIndex >= lineIndex) break;
        const value = JSON.stringify([item.side, item.message]);
        if (seen.has(value)) continue;
        seen.add(value);
        const name = field(item.side === 'L' ? 'left' : 'right').value || item.side;
        const preview = Array.from(item.message).slice(0, 75).join('');
        options.push(new Option(name + ' — ' + preview, value));
      }
      if (message.reply && !seen.has(JSON.stringify(message.reply))) {
        options.push(new Option((message.reply[2] === 'status' ? 'Status — ' : 'Saved quote — ') + Array.from(message.reply[1]).slice(0, 75).join(''), JSON.stringify(message.reply)));
      }
    }
    select.replaceChildren(...options);
    select.disabled = !message;
    select.value = message?.reply === undefined ? 'auto' : JSON.stringify(message.reply);
  }

  function applyMessageTime(reset) {
    const value = field('messageTime').value.trim();
    if (!reset && !value) return;
    if (!reset && /[\[\]]/.test(value)) {
      field('messageTime').setCustomValidity('Time mein square brackets na likhein.');
      field('messageTime').reportValidity();
      return;
    }
    editMessageLine(line => {
      const parts = messageParts(line);
      parts.timeTag = reset ? undefined : [' [time: ' + value + ']'];
      return messageLine(parts);
    });
  }

  for (const event of ['click', 'keyup', 'select', 'focus']) {
    field('messages').addEventListener(event, syncMessageControls, { signal: lifecycle.signal });
  }
  function applyReaction(emoji) {
    editMessageLine(line => {
      const parts = messageParts(line);
      const reaction = parts.reaction === emoji ? '' : emoji;
      return messageLine({...parts, reaction});
    });
  }

  for (const [id, emoji] of Object.entries(reactions)) {
    field(id).onclick = () => applyReaction(emoji);
  }
  field('clearReaction').onclick = () => applyReaction('');

  const qrInput = field('attachmentQrUrl');
  const qrSizeInput = field('attachmentQrSize');
  qrInput.addEventListener('input', () => qrInput.setCustomValidity(''), { signal: lifecycle.signal });
  field('applyAttachmentQr').onclick = () => {
    const url = safeQrUrl(qrInput.value.trim());
    if (!url) {
      qrInput.setCustomValidity('Enter a valid http:// or https:// link.');
      qrInput.reportValidity();
      return;
    }
    if (!qrSizeInput.reportValidity()) return;
    const qrWidth = qrSizeInput.valueAsNumber || undefined;
    editMessageLine(line => messageLine({...messageParts(line), qrUrl: url, qrWidth, qrLogo: field('attachmentQrLogo').checked}));
  };
  const logoPicker = field('attachmentQrImage');
  logoPicker.onchange = async () => {
    const file = logoPicker.files[0];
    logoPicker.value = '';
    if (!file) return;
    const status = field('attachmentQrImageStatus');
    const url = safeQrUrl(qrInput.value.trim());
    if (!url) {
      status.textContent = 'Logo upload se pehle QR link paste karein.';
      return;
    }
    if (!qrSizeInput.reportValidity()) return;
    const qrWidth = qrSizeInput.valueAsNumber || undefined;
    const selected = selectedLine();
    const bodyBeforeUpload = selected.editor.value;
    status.textContent = 'Logo upload ho raha hai…';
    logoPicker.disabled = true;
    try {
      const logo = await loadPhoto(file);
      const id = crypto.randomUUID();
      await persistPhoto(id, logo);
      if (lifecycle.signal.aborted) return;
      const current = selectedLine();
      if (current.start !== selected.start || current.editor.value !== bodyBeforeUpload) {
        status.textContent = 'Attachment dobara select karke logo upload karein.';
        return;
      }
      photos.set(id, logo);
      editMessageLine(line => messageLine({...messageParts(line), qrUrl: url, qrLogo: true, qrLogoId: id, qrWidth}));
    } catch {
      if (!lifecycle.signal.aborted) status.textContent = 'Logo save nahi hua. JPG, PNG ya WebP dobara try karein.';
    } finally {
      logoPicker.disabled = false;
    }
  };
  field('removeAttachmentQrImage').onclick = () => {
    editMessageLine(line => messageLine({...messageParts(line), qrLogoId: undefined}));
  };
  field('removeAttachmentQr').onclick = () => {
    editMessageLine(line => messageLine({...messageParts(line), qrUrl: ''}));
  };

  field('applyCaption').onclick = () => {
    const caption = field('photoCaption').value.trim();
    editMessageLine(line => {
      const parts = messageParts(line);
      const firstLine = parts.body.split('\n', 1)[0];
      const prefix = firstLine.match(sidePrefix)?.[0] || '';
      const photo = firstLine.slice(prefix.length).trim().match(photoMarker);
      if (!photo) return line;
      const marker = prefix + '[Photo' + (photo[1].includes(',') ? 's' : '') + ': ' + photo[1] + ']';
      const captionTag = caption ? ' [caption:' + JSON.stringify(caption) + ']' : '';
      return messageLine({...parts, body: marker + captionTag});
    });
  };

  field('replyTo').onchange = event => {
    const chosen = event.target.value;
    const reply = chosen === 'auto' ? undefined : JSON.parse(chosen);
    editMessageLine(line => messageLine({...messageParts(line), reply}));
  };
  field('messageTime').addEventListener('input', event => event.target.setCustomValidity(''), { signal: lifecycle.signal });
  field('messageTime').addEventListener('keydown', event => {
    if (event.key === 'Enter') applyMessageTime(false);
  }, { signal: lifecycle.signal });
  field('applyTime').onclick = () => applyMessageTime(false);
  field('resetTime').onclick = () => applyMessageTime(true);

  for (const id of inputs) field(id).addEventListener('input', () => update(id === 'messages'), { signal: lifecycle.signal });
  field('resetBubbleColors').onclick = () => {
    for (const id of bubbleColorInputs) field(id).value = field(id).defaultValue;
    update();
  };
  field('useLeft').onclick = () => setMessageSide('L');
  field('useRight').onclick = () => setMessageSide('R');
  field('pageNumberSide').onchange = event => {
    const side = event.target.value;
    if (side === defaultNumberSide) numberSides.delete(current);
    else numberSides.set(current, side);
    draw();
    saveDraft();
  };
  field('header').onclick = () => {
    if (headerOverrides.has(current)) headerOverrides.delete(current);
    else headerOverrides.add(current);
    update();
  };
  field('prev').onclick = () => { current--; draw(); };
  field('next').onclick = () => { current++; draw(); };
  const pageJump = field('pageJump');
  function goToPage() {
    if (!pageJump.reportValidity()) return;
    current = pageJump.valueAsNumber - start;
    draw();
  }
  field('goToPage').onclick = goToPage;
  pageJump.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      goToPage();
    }
  }, { signal: lifecycle.signal });
  function displayPhoto(image) {
    const ratio = Math.min(1, 640 / image.width, 550 / image.height);
    return {image, width: Math.max(1, Math.round(image.width * ratio)), height: Math.max(1, Math.round(image.height * ratio))};
  }

  field('save').onclick = async () => {
    if (exporting || fontIsLoading()) return;
    const scale = field('exportQuality').value === '2' ? 2 : 1;
    const filename = 'chat-page-' + (start + current) + (scale === 2 ? '-2x' : '') + '.png';
    const status = field('exportStatus');
    status.hidden = true;
    exporting = true;
    syncSaveButton();
    let target = canvas;
    try {
      if (scale > 1) {
        target = document.createElement('canvas');
        target.width = canvas.width * scale;
        target.height = canvas.height * scale;
        const exportContext = target.getContext('2d');
        if (!exportContext) throw new Error('Canvas unavailable');
        const previewContext = ctx;
        try {
          ctx = exportContext;
          ctx.scale(scale, scale);
          renderPage();
        } finally {
          ctx = previewContext;
        }
      }
      const blob = await new Promise(resolve => target.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('PNG encoding failed');
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch {
      status.textContent = 'PNG save nahi ho saka. Dobara try karein.';
      status.hidden = false;
    } finally {
      if (target !== canvas) {
        target.width = 0;
        target.height = 0;
      }
      exporting = false;
      syncSaveButton();
    }
  };
  async function loadPhoto(blob) {
    const url = URL.createObjectURL(blob);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const ratio = Math.min(1, 1280 / image.naturalWidth, 1100 / image.naturalHeight);
      const photo = document.createElement('canvas');
      photo.width = Math.max(1, Math.round(image.naturalWidth * ratio));
      photo.height = Math.max(1, Math.round(image.naturalHeight * ratio));
      photo.getContext('2d').drawImage(image, 0, 0, photo.width, photo.height);
      return photo;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function restorePhotos() {
    const ids = new Set(messages.flatMap(message => [message.qrLogoId, message.thumbnailId, message.reply?.[3], ...message.photoIds.slice(0, 4)].filter(Boolean)));
    if (!ids.size) return;
    await Promise.allSettled([...ids].map(async id => {
      const blob = await assets.read(id, lifecycle.signal);
      if (blob) photos.set(id, await loadPhoto(blob));
    }));
    update();
  }

  function chatInsertionPoint() {
    const {editor, start, end} = selectedLine();
    return {text: editor.value, offset: editor.selectionStart === start ? start : end};
  }

  function insertChatLines(lines, {text, offset} = chatInsertionPoint()) {
    if (lifecycle.signal.aborted) return;
    const editor = field('messages');
    if (editor.value !== text) {
      const previousText = text.slice(0, offset);
      const nextText = text.slice(offset);
      if (editor.value.startsWith(previousText)) offset = previousText.length;
      else if (editor.value.endsWith(nextText)) offset = editor.value.length - nextText.length;
      else offset = chatInsertionPoint().offset;
    }
    const before = offset > 0 && editor.value[offset - 1] !== '\n' ? '\n' : '';
    const after = offset < editor.value.length && editor.value[offset] !== '\n' ? '\n' : '';
    const content = lines.join('\n');
    editor.setRangeText(before + content + after, offset, offset, 'end');
    const insertedAt = offset + before.length;
    const insertedEnd = insertedAt + content.length;
    editor.setSelectionRange(insertedEnd, insertedEnd);
    update();
    const insertedIndex = chatBlocks.findIndex(block => block.start === insertedAt);
    const page = pages.findIndex(item => item.rows.some(row => row.lineIndex === insertedIndex));
    if (page >= 0) current = page;
    draw();
    editor.focus();
  }

  field('importWhatsApp').onclick = async event => {
    const button = event.currentTarget;
    const picker = field('whatsappExport');
    const pasteBox = field('whatsappPaste');
    const pastedText = pasteBox.value;
    const feedback = field('whatsappImportFeedback');
    const file = picker.files[0];
    if (!pastedText.trim() && !file) {
      feedback.textContent = 'WhatsApp export ki .txt file select karein ya uska text paste karein.';
      return;
    }
    button.disabled = true;
    try {
      const imported = parseWhatsAppExport(pastedText.trim() ? pastedText : await file.text());
      if (lifecycle.signal.aborted) return;
      const authors = [...new Set(imported.map(message => message.author))];
      if (!authors.length || authors.length > 2) {
        feedback.textContent = 'Ek individual WhatsApp chat ka export upload ya paste karein.';
        return;
      }
      const editor = field('messages');
      const oldDraft = {text: editor.value, left: field('left').value, right: field('right').value,
        quote: field('quote').checked, page: current};
      const appending = Boolean(oldDraft.text.trim());
      if (appending && (authors[0] === oldDraft.right || authors[1] === oldDraft.left)) authors.reverse();
      if (field('whatsappSwapSides').checked) authors.reverse();
      const leftAuthor = authors.length === 1 && appending &&
        ((authors[0] === oldDraft.right) !== field('whatsappSwapSides').checked) ? undefined : authors[0];
      const importedText = formatWhatsAppImport(imported, leftAuthor, field('whatsappDateOrder').value === 'month');
      const separator = appending && !oldDraft.text.endsWith('\n') ? '\n' : '';
      const insertionPoint = appending ? oldDraft.text.length + separator.length : 0;
      editor.value = appending ? oldDraft.text + separator + importedText : importedText;
      editor.setSelectionRange(insertionPoint, insertionPoint);
      if (!appending) {
        field('left').value = authors[0];
        field('right').value = authors[1] || '';
        field('quote').checked = false;
        current = 0;
      }
      update(false, false);
      if (pages.length > 1000) {
        editor.value = oldDraft.text;
        field('left').value = oldDraft.left;
        field('right').value = oldDraft.right;
        field('quote').checked = oldDraft.quote;
        current = oldDraft.page;
        update(false, false);
        feedback.textContent = 'Is import se book ki 1,000 se zyada pages ban rahi hain. Baaki chat nayi book mein import karein.';
        return;
      }
      saveDraft();
      picker.value = '';
      pasteBox.value = '';
      feedback.textContent = imported.length + ' messages import hue · ' + pages.length + ' pages.';
    } catch {
      feedback.textContent = 'WhatsApp export read nahi ho saka.';
    } finally {
      button.disabled = false;
    }
  };

  async function addStatusReply(side) {
    const insertion = chatInsertionPoint();
    const caption = field('statusCaption').value.trim();
    const file = field('statusPhoto').files[0];
    const reply = field('statusReply').value.trim().replace(/\s*\r?\n\s*/g, ' ');
    const feedback = field('statusReplyFeedback');
    if ((!caption && !file) || !reply) {
      feedback.textContent = 'Status text ya photo aur reply add karein.';
      return;
    }
    const buttons = [field('receiveStatusReply'), field('sendStatusReply')];
    buttons.forEach(button => { button.disabled = true; });
    try {
      const quote = [side === 'L' ? 'R' : 'L', caption || 'Photo', 'status'];
      if (file) {
        feedback.textContent = 'Status photo upload ho rahi hai…';
        const photo = await loadPhoto(file);
        const id = crypto.randomUUID();
        await persistPhoto(id, photo);
        photos.set(id, photo);
        quote.push(id);
      }
      if (lifecycle.signal.aborted) return;
      insertChatLines([messageLine({body: side + ': ' + reply, reply: quote})], insertion);
      for (const id of ['statusCaption', 'statusPhoto', 'statusReply']) field(id).value = '';
      feedback.textContent = 'Status reply add ho gaya.';
    } catch {
      feedback.textContent = 'Status photo add nahi ho saki. Dobara try karein.';
    } finally {
      buttons.forEach(button => { button.disabled = false; });
    }
  }

  field('receiveStatusReply').onclick = () => addStatusReply('L');
  field('sendStatusReply').onclick = () => addStatusReply('R');

  for (const type of ['Photo', 'Video']) {
    const attachment = { kind: 'once-' + type.toLowerCase(), name: type + ' · View once', detail: 'View once' };
    const marker = '[Attachment:' + JSON.stringify(attachment) + ']';
    field('receiveOnce' + type).onclick = () => insertChatLines(['L: ' + marker]);
    field('sendOnce' + type).onclick = () => insertChatLines(['R: ' + marker]);
  }

  function addLocation(side) {
    const name = field('locationName').value.trim() || 'Location';
    const detail = field('locationAddress').value.trim();
    const attachment = {kind: 'location', name, detail};
    insertChatLines([side + ': [Attachment:' + JSON.stringify(attachment) + ']']);
  }

  field('receiveLocation').onclick = () => addLocation('L');
  field('sendLocation').onclick = () => addLocation('R');

  function addCall(side) {
    const kind = field('callKind').value;
    const name = kind === 'video-call' ? 'Video call' : 'Audio call';
    const detail = field('callStatus').value;
    const duration = detail === 'Completed' ? field('callDuration').value.trim() : '';
    const attachment = {kind, name, detail, duration};
    insertChatLines([side + ': [Attachment:' + JSON.stringify(attachment) + ']']);
  }

  field('receiveCall').onclick = () => addCall('L');
  field('sendCall').onclick = () => addCall('R');
  field('callStatus').addEventListener('change', () => {
    field('callDuration').disabled = field('callStatus').value !== 'Completed';
  }, { signal: lifecycle.signal });

  function documentDetail(file) {
    const extension = file.name.match(/\.([a-z0-9]{1,8})$/i)?.[1].toUpperCase() || 'File';
    const formatter = new Intl.NumberFormat(undefined, {style: 'unit', unitDisplay: 'short',
      unit: file.size >= 1048576 ? 'megabyte' : file.size >= 1024 ? 'kilobyte' : 'byte', maximumFractionDigits: 1});
    const value = file.size / (file.size >= 1048576 ? 1048576 : file.size >= 1024 ? 1024 : 1);
    return extension + ' · ' + formatter.format(value);
  }

  function formatDuration(duration, fallback) {
    const seconds = Math.floor(duration);
    return Number.isFinite(seconds) && seconds >= 0
      ? Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
      : fallback;
  }

  async function persistPhoto(id, photo) {
    const blob = await new Promise(resolve => photo.toBlob(resolve, 'image/webp', 0.88));
    if (!blob) throw new Error('Thumbnail encoding failed');
    await assets.write(id, blob, lifecycle.signal);
  }

  async function videoAttachment(file) {
    const {detail, thumbnail} = await new Promise(resolve => {
      const video = document.createElement('video');
      const url = URL.createObjectURL(file);
      const finish = capture => {
        clearTimeout(timeout);
        video.onloadeddata = video.onerror = null;
        const detail = formatDuration(video.duration, 'Video');
        let thumbnail;
        if (capture && video.videoWidth && video.videoHeight) {
          try {
            const frame = document.createElement('canvas');
            const density = Math.min(2, video.videoWidth / 536, video.videoHeight / 292);
            frame.width = Math.max(1, Math.round(536 * density));
            frame.height = Math.max(1, Math.round(292 * density));
            const scale = Math.max(frame.width / video.videoWidth, frame.height / video.videoHeight);
            const width = frame.width / scale;
            const height = frame.height / scale;
            frame.getContext('2d').drawImage(video, (video.videoWidth - width) / 2,
              (video.videoHeight - height) / 2, width, height, 0, 0, frame.width, frame.height);
            thumbnail = frame;
          } catch {}
        }
        video.removeAttribute('src');
        URL.revokeObjectURL(url);
        resolve({detail, thumbnail});
      };
      const timeout = setTimeout(() => finish(false), 3500);
      video.preload = 'auto';
      video.muted = true;
      video.playsInline = true;
      video.onloadeddata = () => finish(true);
      video.onerror = () => finish(false);
      video.src = url;
    });
    const attachment = {kind: 'video', name: file.name, detail};
    if (thumbnail) {
      const id = crypto.randomUUID();
      photos.set(id, thumbnail);
      attachment.thumbnailId = id;
      try {
        await persistPhoto(id, thumbnail);
      } catch {
        return {attachment, unsaved: true};
      }
    }
    return {attachment, unsaved: false};
  }

  function voiceDetail(file) {
    return new Promise(resolve => {
      const url = URL.createObjectURL(file);
      const audio = document.createElement('audio');
      const finish = duration => {
        clearTimeout(timeout);
        audio.onloadedmetadata = audio.onerror = null;
        audio.removeAttribute('src');
        URL.revokeObjectURL(url);
        resolve(formatDuration(duration, 'Voice message'));
      };
      const timeout = setTimeout(() => finish(NaN), 2500);
      audio.preload = 'metadata';
      audio.onloadedmetadata = () => finish(audio.duration);
      audio.onerror = () => finish(NaN);
      audio.src = url;
    });
  }

  for (const kind of ['document', 'voice', 'video']) {
    const title = kind[0].toUpperCase() + kind.slice(1);
    const picker = field(kind + 'Files');
    const receive = field('receive' + title);
    const send = field('send' + title);
    let selection;
    function choose(side) {
      selection = {side, insertion: chatInsertionPoint()};
      picker.click();
    }
    receive.onclick = () => choose('L');
    send.onclick = () => choose('R');
    picker.onchange = async () => {
      const {side, insertion} = selection;
      const files = [...picker.files];
      picker.value = '';
      if (!files.length) return;
      receive.disabled = send.disabled = true;
      const status = field('attachmentStatus');
      status.hidden = false;
      status.textContent = title + ' add ho rahe hain…';
      try {
        const results = await Promise.all(files.map(async file => {
          if (kind === 'video') return videoAttachment(file);
          const detail = kind === 'document' ? documentDetail(file) : await voiceDetail(file);
          return {attachment: {kind, name: file.name, detail}};
        }));
        insertChatLines(results.map(({attachment}) => side + ': [Attachment:' + JSON.stringify(attachment) + ']'), insertion);
        const unsaved = results.filter(result => result.unsaved).length;
        status.textContent = results.length + ' ' + kind + ' message add hue.' +
          (unsaved ? ' ' + unsaved + ' thumbnail refresh ke baad restore nahi honge.' : '');
      } catch {
        status.textContent = title + ' message add nahi ho saka.';
      } finally {
        receive.disabled = send.disabled = false;
      }
    };
  }

  function choosePhotos(side) {
    photoSelection = {side, insertion: chatInsertionPoint()};
    field('photoFiles').click();
  }

  field('receivePhoto').onclick = () => choosePhotos('L');
  field('sendPhoto').onclick = () => choosePhotos('R');
  field('photoFiles').onchange = async event => {
    const {side, insertion} = photoSelection;
    const files = [...event.target.files];
    event.target.value = '';
    if (!files.length) return;
    field('receivePhoto').disabled = true;
    field('sendPhoto').disabled = true;
    const status = field('photoStatus');
    status.hidden = false;
    status.textContent = 'Photos add ho rahi hain…';
    const ids = [];
    let failed = 0;
    let unsaved = 0;
    for (const file of files) {
      try {
        const photo = await loadPhoto(file);
        const id = crypto.randomUUID();
        photos.set(id, photo);
        ids.push(id);
        try {
          await persistPhoto(id, photo);
        } catch {
          unsaved++;
        }
      } catch {
        failed++;
      }
    }
    if (ids.length) {
      const marker = ids.length === 1 ? '[Photo: ' + ids[0] + ']' : '[Photos: ' + ids.join(',') + ']';
      insertChatLines([side + ': ' + marker], insertion);
    }
    status.textContent = [
      ids.length ? ids.length + ' photo add hui.' : '',
      failed ? failed + ' photo khul nahi saki.' : '',
      unsaved ? unsaved + ' photo refresh ke baad restore nahi hogi.' : ''
    ].filter(Boolean).join(' ');
    field('receivePhoto').disabled = false;
    field('sendPhoto').disabled = false;
  };

  field('sample').onclick = () => {
    const editor = field('messages');
    if (editor.value.trim() && !confirm('Abhi ka chat text sample se badlein?')) return;
    editor.value = ['L: Hie jeet ji', 'R: Hie Paurishi !', 'L: Kaise ho aap?', 'R: ap jese ho.. wesa hi hu same...', 'L: Mai kaisi hu batao?', 'R: jesa mai hu... vese hi ap ho', '/date 07 Jun 2024', 'L: 🤨', 'R: 😌'].join('\n');
    current = 0;
    update();
    editor.focus();
  };
  update();
  restorePhotos().finally(() => {
    if (lifecycle.signal.aborted) return;
    loaded = true;
    saveDraft();
  });
  for (const [name, family] of Object.entries(embeddedFamilies)) {
    document.fonts.load('400 39px ' + JSON.stringify(name)).catch(error => {
      console.error(name + ' could not be loaded', error);
    }).finally(() => {
      pendingFonts.delete(family);
      if (selectedFonts().includes(family)) update();
    });
  }
  return () => lifecycle.abort();
}
