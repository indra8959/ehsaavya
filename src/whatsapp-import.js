const exportLine = /^\[?(\d{1,4}[/.\-]\d{1,2}[/.\-]\d{1,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?(?:[ \u00a0\u202f]*[ap]\.?m\.?)?)(?:\]\s*|\s+[-–]\s+)(.*)$/i;
const authorLine = /^(.{1,120}?):\s+(.*)$/;
const directionMarks = /^[\u200e\u200f\u202a-\u202e\ufeff]+/;
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function parseWhatsAppExport(text) {
  const messages = [];
  let current;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(directionMarks, '');
    const header = line.match(exportLine);
    if (header) {
      const author = header[3].replace(directionMarks, '').match(authorLine);
      current = author && { date: header[1], time: header[2].replace(/\s+/g, ' '),
        author: author[1].trim(), text: author[2] };
      if (current) messages.push(current);
    } else if (current) {
      current.text += '\n' + raw;
    }
  }
  return messages.filter(message => message.text.trim());
}

function displayDate(value, monthFirst) {
  const [first, second, third] = value.split(/[/.\-]/);
  const iso = first.length === 4;
  const day = Number(iso ? third : monthFirst ? second : first);
  const month = Number(iso || !monthFirst ? second : first);
  const year = iso ? first : third.length === 2 ? '20' + third : third;
  return day >= 1 && day <= 31 && months[month - 1]
    ? day + ' ' + months[month - 1] + ' ' + year : value;
}

export function formatWhatsAppImport(messages, leftAuthor, monthFirst) {
  let previousDate;
  const lines = [];
  for (const message of messages) {
    if (message.date !== previousDate) {
      lines.push('/date ' + displayDate(message.date, monthFirst));
      previousDate = message.date;
    }
    // Keep literal message lines from being read as editor directives or metadata.
    const body = message.text.trimEnd().split('\n').map((line, index) => {
      const metadata = /\[(?:reply|reaction|qr|time):/i;
      const attachment = /^\s*\[(?:photos?|attachment):/i;
      const directive = /^\s*(?:[LR]:|\/date\s+)/i;
      const literal = (!index && attachment.test(line)) || (index && directive.test(line));
      return (literal ? '\u200b' : '') + line.replace(metadata, match => match.replace(':', '\u200b:'));
    }).join('\n');
    lines.push((message.author === leftAuthor ? 'L: ' : 'R: ') + body + ' [time: ' + message.time + ']');
  }
  return lines.join('\n');
}
