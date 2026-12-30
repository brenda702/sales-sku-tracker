export type Sheet = { name: string; columns: { label: string; money?: boolean; width?: number }[]; rows: (string | number | null)[][] }
const save = (b: Blob, name: string) => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000) }
// Text that starts like a formula is quoted so a spreadsheet will not run it
const safe = (v: string | number | null) => typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
export const toCsv = (rows: (string | number | null)[][]) => rows.map(r => r.map(c => { const s = String(safe(c) ?? ''); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }).join(',')).join('\r\n')
export function saveCsv(sheets: Sheet[], file: string) { const many = sheets.length > 1; save(new Blob(['\uFEFF' + sheets.map(s => toCsv([...(many ? [[s.name]] : []), s.columns.map(c => c.label), ...s.rows])).join('\r\n\r\n')], { type: 'text/csv;charset=utf-8' }), `${file}.csv`) }
export async function saveXlsx(sheets: Sheet[], file: string) {
  const write = (await import('write-excel-file/browser')).default
  const data = sheets.map(s => ({ sheet: s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31), stickyRowsCount: 1, columns: s.columns.map(c => ({ width: c.width ?? (c.money ? 14 : 16) })), data: [s.columns.map(c => ({ value: c.label, fontWeight: 'bold' as const })), ...s.rows.map(r => r.map((v, i) => v == null ? null : typeof v === 'number' ? { value: v, type: Number, format: s.columns[i].money ? '#,##0.00' : '#,##0.##' } : { value: v, type: String }))] }))
  await write(data as never).toFile(`${file}.xlsx`)
}
export async function savePdf(title: string, note: string, paragraphs: string[], sheets: Sheet[], file: string) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const d = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' }), W = 269
  d.setFont('helvetica', 'bold').setFontSize(17).setTextColor('#1F2937').text(title, 14, 18); d.setFont('helvetica', 'normal').setFontSize(10).setTextColor('#6B7280').text(note, 14, 25)
  let y = 34; d.setTextColor('#1F2937').setFontSize(11)
  for (const p of paragraphs) { const l = d.splitTextToSize(p, W); d.text(l, 14, y); y += l.length * 5.2 + 2 }
  for (const s of sheets) {
    if (y > 170) { d.addPage(); y = 18 }
    d.setFont('helvetica', 'bold').setFontSize(12).text(s.name, 14, y + 4)
    autoTable(d, { startY: y + 7, margin: { left: 14, right: 14 }, head: [s.columns.map(c => c.label)], body: s.rows.map(r => r.map((v, i) => v == null ? '-' : typeof v === 'number' ? v.toLocaleString('en-SG', s.columns[i].money ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 1 }) : v)), styles: { fontSize: 8.5, cellPadding: 1.8, textColor: '#1F2937' }, headStyles: { fillColor: '#64748B', textColor: '#FFFFFF' }, alternateRowStyles: { fillColor: '#F8F9FC' }, didParseCell: c => { if (c.column.index > 0 && s.rows.some(r => typeof r[c.column.index] === 'number')) c.cell.styles.halign = 'right' } })
    y = (d as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8
  }
  d.save(`${file}.pdf`)
}
