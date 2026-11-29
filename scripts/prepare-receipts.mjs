// Produces ignored, local-only runtime values. Never place source records in public/ or app/.
import fs from 'node:fs';
const [inputPath, outputPath] = process.argv.slice(2);
if (!inputPath || !outputPath) throw new Error('Usage: node scripts/prepare-receipts.mjs <source.json|participation.html> .dev.vars');
const sourceText = fs.readFileSync(inputPath, 'utf8');
const embedded = sourceText.match(/<script id="record-data" type="application\/json">([\s\S]*?)<\/script>/);
const input = JSON.parse(embedded ? embedded[1] : sourceText);

function emptyData(asOf) {
  return {
    asOf,
    definitions: {
      science: { name: '과학기술과문명', titles: ['전시 감상문', '중간과제 계획서', '전시 감상문 · 3차', null, null] },
      ai: { name: '인공지능과현대사회', titles: [null, '특강 감상문', null, null, null] },
    },
    students: {},
  };
}

function noteForSubmission(record, receivedAt) {
  const text = [record.status, record.note, ...(record.feedback || []).map(item => item.status)].filter(Boolean).join(' ');
  if (text.includes('첨부 만료')) return '제출 내역이 있으며, 첨부파일은 다시 확인이 필요합니다.';
  if (text.includes('계획서 미확인')) return '첨부파일이 수업 안내자료여서 계획서 확인이 필요합니다.';
  if (text.includes('적용 항목 확인 필요')) return '제출 내역이 있으며, 과제 적용 항목을 확인하고 있습니다.';
  if (!receivedAt) return '제출 파일 확인 · 수신 시각 미확인';
  return null;
}

function fromParticipationRecords(source) {
  const result = emptyData(source.asOf);
  for (const student of source.students) {
    const enrollment = {course:student.course, section:student.section, items:{}};
    for (const ec of student.ec || []) {
      if (!ec.received) continue;
      const number = ec.slot === 'LECTURE' ? 2 : /^EC([1-5])$/.exec(ec.slot)?.[1];
      if (!number) continue;
      const timestamps = [ec.receivedAt, ...(ec.feedback || []).map(item => item.receivedAt)].filter(Boolean).sort();
      const receivedAt = timestamps[0] || null;
      enrollment.items[number] = ['submitted', receivedAt, noteForSubmission(ec, receivedAt)];
    }
    if (student.course === 'science') {
      const confirmed = (source.records || []).filter(record => record.id === student.id && record.status === '명부 일치');
      enrollment.participation = {
        presentation: confirmed.filter(record => record.role === '발표').length,
        moderator: confirmed.filter(record => record.role === '사회자').length,
      };
    }
    (result.students[student.id] ||= []).push(enrollment);
  }
  return result;
}

function fromReceiptExport(source) {
  const result = emptyData(source.asOf);
  for (const r of source.roster) {
    const course = r.course === '과학기술과문명' ? 'science' : 'ai';
    const enrollment = { course, section: r.section, items: {} };
    const submissions = source.submissions.filter(s => s.studentId === r.studentId && s.course === r.course && s.section === r.section);
    // Keep known receipt times first; file-only confirmations may have no timestamp.
    for (const s of submissions.sort((a, b) => (a.receivedAt || '\uffff').localeCompare(b.receivedAt || '\uffff'))) {
      const number = course === 'science' ? s.assignment.startsWith('EC1 ') ? 1 : s.assignment === 'EC2 중간과제 계획서' ? 2 : null : s.assignment === '특강 감상문' ? 2 : null;
      if (!number || enrollment.items[number]) continue;
      enrollment.items[number] = ['submitted', s.receivedAt || null, noteForSubmission(s, s.receivedAt || null)];
    }
    (result.students[r.studentId] ||= []).push(enrollment);
  }
  return result;
}

const data = Array.isArray(input.students) && Array.isArray(input.records)
  ? fromParticipationRecords(input)
  : fromReceiptExport(input);
const serialized = JSON.stringify(data);
const chunks = [];
let chunk = '';
for (const character of serialized) {
  if (Buffer.byteLength(chunk + character, 'utf8') > 3500) { chunks.push(chunk); chunk = ''; }
  chunk += character;
}
if (chunk) chunks.push(chunk);
if (chunks.length > 8) throw new Error('Runtime dataset exceeds configured size');
if (serialized.includes("'")) throw new Error('Unexpected single quote in fixed-schema dataset');
const output = ['EC_DEMO_MODE="false"', ...chunks.map((value, i) => `EC_DATA_JSON_${i + 1}='${value}'`)].join('\n') + '\n';
fs.writeFileSync(outputPath, output, { mode: 0o600 });
const enrollments = Object.values(data.students).flat();
console.log(JSON.stringify({ students: Object.keys(data.students).length, enrollments: enrollments.length, submitted: enrollments.reduce((n, e) => n + Object.keys(e.items).length, 0), bytes: Buffer.byteLength(serialized), chunks: chunks.length }));
