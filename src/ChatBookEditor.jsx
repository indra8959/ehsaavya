import React, { useEffect, useRef } from 'react';
import { mountChatBook } from './chat-book-canvas.js';
import './chat-book.css';

export default function ChatBookEditor({ initial, onChange, assets }) {
  const root = useRef(null);
  useEffect(() => mountChatBook(root.current, initial, onChange, assets), [initial, onChange, assets]);
  return (
    <div ref={root} className="chat-book">
<aside>
<h1>Create chats book</h1>
<p>Naya bubble shuru karne ke liye <code>L:</code> ya <code>R:</code> likhein. Enter se text usi bubble mein nayi line par rahega.</p>
<div className="row">
<div><label htmlFor="left">Left naam</label><input id="left" defaultValue="Famale" /></div>
<div><label htmlFor="right">Right naam</label><input id="right" defaultValue="Male" /></div>
</div>
<div className="row">
<div><label htmlFor="date">Page ki date</label><input id="date" defaultValue="07 Jun 2024" /></div>
<div><label htmlFor="time">Default time</label><input id="time" defaultValue="2:39 pm" /></div>
</div>
<div className="row">
<div><label htmlFor="start">Pehla page number</label><input id="start" type="number" min="1" max="99999" defaultValue="55" /></div>
<div><label htmlFor="pageNumberFont">Page number ka font</label>
<select id="pageNumberFont">
<option value="auto">Chat wala font</option>
<option value="reference">Reference jaisa script</option>
<option value="niconne">Niconne</option>
<option value="monomakh">Monomakh</option>
<option value="passionsConflict">Passions Conflict</option>
<option value="chancery">Apple Chancery</option>
<option value="georgia">Georgia</option>
<option value="palatino">Palatino</option>
<option value="arial">Arial</option>
<option value="times">Times New Roman</option>
</select></div>
</div>
<label htmlFor="pageNumberSide">Is page ke number box ki position</label>
<select id="pageNumberSide" defaultValue="right">
<option value="right">Bottom right</option>
<option value="left">Bottom left</option>
</select>
<label className="check"><input id="showTopDate" type="checkbox" /> Page ke top par date dikhayein</label>
<label htmlFor="fontChoice">Chat image ka font</label>
<select id="fontChoice" className="row">
<option value="reference">Reference jaisa script</option>
<option value="niconne">Niconne</option>
<option value="monomakh">Monomakh</option>
<option value="passionsConflict">Passions Conflict</option>
<option value="chancery">Apple Chancery</option>
<option value="georgia">Georgia</option>
<option value="palatino">Palatino</option>
<option value="arial">Arial</option>
<option value="times">Times New Roman</option>
</select>
<label htmlFor="headerFont">Header ka font</label>
<select id="headerFont" className="row">
<option value="auto">Chat wala font</option>
<option value="reference">Reference jaisa script</option>
<option value="niconne">Niconne</option>
<option value="monomakh">Monomakh</option>
<option value="passionsConflict">Passions Conflict</option>
<option value="chancery">Apple Chancery</option>
<option value="georgia">Georgia</option>
<option value="palatino">Palatino</option>
<option value="arial">Arial</option>
<option value="times">Times New Roman</option>
</select>
<label htmlFor="replyNameFont">Reply name ka font</label>
<select id="replyNameFont" className="row">
<option value="auto">Automatic</option>
<option value="reference">Reference jaisa script</option>
<option value="niconne">Niconne</option>
<option value="monomakh">Monomakh</option>
<option value="passionsConflict">Passions Conflict</option>
<option value="chancery">Apple Chancery</option>
<option value="georgia">Georgia</option>
<option value="palatino">Palatino</option>
<option value="arial">Arial</option>
<option value="times">Times New Roman</option>
</select>
<details>
<summary>Bubble colors</summary>
<div className="row">
<div><label htmlFor="leftColorStart">Left color</label><input id="leftColorStart" type="color" defaultValue="#222222" /></div>
<div><label htmlFor="leftColorEnd">Left gradient ka doosra color</label><input id="leftColorEnd" type="color" defaultValue="#515151" /></div>
<div><label htmlFor="rightColor">Right color</label><input id="rightColor" type="color" defaultValue="#eaeaea" /></div>
</div>
<button id="resetBubbleColors" type="button">Default colors wapas laayein</button>
</details>
<details>
<summary>WhatsApp chat import karein</summary>
<label htmlFor="whatsappExport">WhatsApp export (.txt)</label>
<input id="whatsappExport" type="file" accept=".txt,text/plain" />
<label htmlFor="whatsappPaste">Ya WhatsApp export ka text paste karein</label>
<textarea id="whatsappPaste" rows={4} />
<label htmlFor="whatsappDateOrder">Export mein date format</label>
<select id="whatsappDateOrder">
<option value="day">Day / Month / Year</option>
<option value="month">Month / Day / Year</option>
</select>
<label className="check"><input id="whatsappSwapSides" type="checkbox" /> Left aur right swap karein</label>
<button id="importWhatsApp" type="button">Import chat</button>
<p id="whatsappImportFeedback" role="status"></p>
</details>
<label htmlFor="messages">Chat text</label>
<div className="message-tools" aria-label="Message ki side">
<button id="useLeft" type="button">← Left</button>
<button id="useRight" type="button">Right →</button>
</div>
<textarea id="messages" placeholder="L: Hie jeet ji&#10;Kaise ho aap?&#10;R: Main theek hoon!"></textarea>
<p>File beech mein add karne ke liye cursor us message par rakhein. Message ke start par file usse pehle, baaki jagah uske baad judegi.</p>
<div className="message-tools" aria-label="Photo message">
<button id="receivePhoto" type="button">← Photo receive</button>
<button id="sendPhoto" type="button">Photo send →</button>
</div>
<input id="photoFiles" type="file" accept="image/*" multiple hidden />
<p id="photoStatus" role="status" hidden></p>
<div id="captionControls" className="time-tools" hidden>
<label htmlFor="photoCaption">Selected photo ka caption</label>
<textarea id="photoCaption" rows="2" placeholder="Photo ke neeche dikhne wala text"></textarea>
<div className="message-tools">
<button id="applyCaption" type="button">Caption save karein</button>
</div>
</div>
<div className="message-tools" aria-label="Document message">
<button id="receiveDocument" type="button">← Document receive</button>
<button id="sendDocument" type="button">Document send →</button>
</div>
<div className="message-tools" aria-label="Voice message">
<button id="receiveVoice" type="button">← Voice receive</button>
<button id="sendVoice" type="button">Voice send →</button>
</div>
<div className="message-tools" aria-label="Video message">
<button id="receiveVideo" type="button">← Video receive</button>
<button id="sendVideo" type="button">Video send →</button>
</div>
<fieldset className="time-tools">
<legend>View once messages</legend>
<div className="message-tools">
<button id="receiveOncePhoto" type="button">← View once photo receive</button>
<button id="sendOncePhoto" type="button">View once photo send →</button>
<button id="receiveOnceVideo" type="button">← View once video receive</button>
<button id="sendOnceVideo" type="button">View once video send →</button>
</div>
</fieldset>
<input id="videoFiles" type="file" accept="video/*,.mp4,.mov,.webm,.m4v,.mkv" multiple hidden />
<input id="documentFiles" type="file" multiple hidden />
<input id="voiceFiles" type="file" accept="audio/*,.ogg,.opus,.m4a,.aac,.mp3,.wav,.webm" multiple hidden />
<p id="attachmentStatus" role="status" hidden></p>
<fieldset id="attachmentQr" className="time-tools" disabled>
  <legend>Attachment QR code</legend>
  <label htmlFor="attachmentQrUrl">Image, video, voice ya document link</label>
  <input id="attachmentQrUrl" type="url" placeholder="https://…" maxLength={500} />
  <label htmlFor="attachmentQrSize">QR size (px)</label>
  <input id="attachmentQrSize" type="number" min={100} max={400} step={1} placeholder="Auto" />
  <p>Auto ke liye blank rakhein. Size attachment ki available jagah ke hisaab se adjust ho sakta hai.</p>
  <label className="check"><input id="attachmentQrLogo" type="checkbox" /> Show center logo</label>
  <label htmlFor="attachmentQrImage">Upload custom logo</label>
  <input id="attachmentQrImage" type="file" accept="image/png,image/jpeg,image/webp" />
  <p id="attachmentQrImageStatus" role="status"></p>
  <div className="message-tools">
    <button id="removeAttachmentQrImage" type="button">Custom logo hataayein</button>
    <button id="applyAttachmentQr" type="button">QR lagayein</button>
    <button id="removeAttachmentQr" type="button">QR hataayein</button>
  </div>
  <p>Chat text mein attachment par cursor rakhein. QR attachment ke bottom-right corner mein dikhega. Chhoti photo par jagah kam ho to QR neeche dikhega.</p>
</fieldset>
<div className="time-tools">
<label htmlFor="messageTime">Selected message ka time</label>
<input id="messageTime" placeholder="Jaise 4:15 pm" maxLength="30" />
<div className="message-tools">
<button id="applyTime" type="button">Time lagayein</button>
<button id="resetTime" type="button">Default time use karein</button>
</div>
</div>
<div className="time-tools">
<label htmlFor="replyTo">Reply kis message ko</label>
<select id="replyTo" aria-describedby="replyHelp" disabled></select>
<p id="replyHelp">Reply ki line par cursor rakhein, phir pehle ka message chunein.</p>
</div>
<details>
<summary>Status reply add karein</summary>
<label htmlFor="statusCaption">Status text or caption</label>
<input id="statusCaption" maxLength={240} />
<label htmlFor="statusPhoto">Status photo (optional)</label>
<input id="statusPhoto" type="file" accept="image/*" />
<label htmlFor="statusReply">Reply message</label>
<textarea id="statusReply" rows={2} maxLength={2000} />
<div className="message-tools">
<button id="receiveStatusReply" type="button">← Incoming reply</button>
<button id="sendStatusReply" type="button">Outgoing reply →</button>
</div>
<p id="statusReplyFeedback" role="status"></p>
</details>
<details>
<summary>Audio / Video call add karein</summary>
<div className="row">
<div><label htmlFor="callKind">Call type</label><select id="callKind">
<option value="audio-call">Audio call</option>
<option value="video-call">Video call</option>
</select></div>
<div><label htmlFor="callStatus">Call status</label><select id="callStatus">
<option value="Completed">Completed</option>
<option value="Missed">Missed</option>
<option value="Declined">Declined</option>
<option value="No answer">No answer</option>
</select></div>
</div>
<label htmlFor="callDuration">Duration (optional)</label>
<input id="callDuration" placeholder="Jaise 02:15" maxLength="24" />
<div className="message-tools">
<button id="receiveCall" type="button">← Incoming call</button>
<button id="sendCall" type="button">Outgoing call →</button>
</div>
</details>
<details>
<summary>Location add karein</summary>
<label htmlFor="locationName">Jagah ka naam</label>
<input id="locationName" placeholder="Jaise City Park" maxLength="90" />
<label htmlFor="locationAddress">Address ya coordinates (optional)</label>
<input id="locationAddress" placeholder="Jaise MG Road, Pune" maxLength="160" />
<div className="message-tools">
<button id="receiveLocation" type="button">← Location receive</button>
<button id="sendLocation" type="button">Location send →</button>
</div>
</details>
<fieldset id="reactionControls" className="time-tools" disabled>
<legend>Selected message ka reaction</legend>
<div className="message-tools reaction-options">
<button id="reactLike" type="button" aria-label="Like" aria-pressed="false">👍</button>
<button id="reactLove" type="button" aria-label="Love" aria-pressed="false">❤️</button>
<button id="reactLaugh" type="button" aria-label="Laugh" aria-pressed="false">😂</button>
<button id="reactWow" type="button" aria-label="Surprised" aria-pressed="false">😮</button>
<button id="reactSad" type="button" aria-label="Sad" aria-pressed="false">😢</button>
<button id="reactThanks" type="button" aria-label="Thanks" aria-pressed="false">🙏</button>
<button id="clearReaction" type="button" disabled>Hataayein</button>
</div>
</fieldset>
<label className="check"><input id="quote" type="checkbox" defaultChecked /> Right reply mein pichhla left message dikhayein</label>
<details><summary>Message side aur date kaise badlein</summary>
<p>Bubble ke text par cursor rakhkar Left ya Right se uski side badlein.</p>
<p><code>L: Hello</code> se left aur <code>R: Hi</code> se right. Bina prefix ki agli line usi bubble mein judegi.</p>
<p>Kisi message ka time badalne ke liye uski line par cursor rakhein aur time lagayein. Us line mein time <code>[time: 4:15 pm]</code> ke roop mein save hoga.</p>
<p>Beech mein date dikhane ke liye ek line par <code>/date 08 Jun 2024</code> likhein.</p></details>
<button id="sample" type="button">Sample bharein</button>
</aside>
<section className="preview" aria-label="Chat image preview">
<div className="bar">
<button id="prev" type="button" aria-label="Pichhla page">‹</button>
<span id="pageLabel" aria-live="polite">1 / 1</span>
<button id="next" type="button" aria-label="Agla page">›</button>
<div className="page-jump">
<input id="pageJump" type="number" step="1" required aria-label="Printed page number" />
<button id="goToPage" type="button">Go to page</button>
</div>
<button id="header" type="button">Is page ka header hatayein</button>
<select id="exportQuality" className="export-quality" aria-label="PNG quality">
<option value="1">Standard · 1500 × 2376</option>
<option value="2">High (2×) · 3000 × 4752</option>
</select>
<button id="save" type="button" className="primary">PNG save karein</button>
</div>
<p id="exportStatus" className="export-status" role="status" hidden></p>
<canvas id="art" width="1500" height="2376" aria-label="1500 × 2376 chat image"></canvas>
</section>
    </div>
  );
}
