import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import type { PDFFont } from 'pdf-lib'
import { amountText, currencyLabel, dateText, documentNumber } from '../src/domain'
import type { Bill } from '../src/domain'

function printable(input: string, font: PDFFont) {
  return [...input.normalize('NFC')].map(character => {
    if (character === '\n') return character
    try {
      font.encodeText(character)
      return character
    } catch {
      return character === '\t' ? ' ' : '?'
    }
  }).join('')
}

function lines(input: string, font: PDFFont, size: number, width: number) {
  return printable(input, font).split('\n').flatMap(paragraph => {
    const output: string[] = []
    let current = ''
    for (const character of paragraph) {
      if (font.widthOfTextAtSize(current + character, size) > width) {
        const space = current.lastIndexOf(' ')
        if (space > 0) {
          output.push(current.slice(0, space))
          current = current.slice(space + 1)
        } else {
          output.push(current)
          current = ''
        }
      }
      current += character
    }
    return [...output, current]
  })
}

export async function createPdf(bill: Bill) {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const ink = rgb(0.10, 0.18, 0.16)
  const green = rgb(0.08, 0.25, 0.20)
  const muted = rgb(0.33, 0.40, 0.38)
  const divider = rgb(0.86, 0.89, 0.87)
  const label = bill.kind === 'invoice' ? 'Invoice' : 'Quotation'
  const width = 595
  const height = 842
  const left = 48
  const right = 547
  let page = pdf.addPage([width, height])
  let y = 786

  const draw = (text: string, x: number, top = y, size = 11, fontFace = font, color = ink) =>
    page.drawText(printable(text, fontFace), { x, y: top, size, font: fontFace, color })
  const drawRight = (text: string, x: number, size = 11, fontFace = font) =>
    draw(text, x - fontFace.widthOfTextAtSize(printable(text, fontFace), size), y, size, fontFace)
  const rule = (top: number) => page.drawLine({
    start: { x: left, y: top }, end: { x: right, y: top }, thickness: 0.8, color: divider,
  })
  const heading = () => {
    draw(label, left, y, 26, bold, green)
    drawRight(documentNumber(bill), right, 13, bold)
    y -= 34
  }
  const nextPageIfNeeded = (heightNeeded: number) => {
    if (y - heightNeeded >= 66) return false
    page = pdf.addPage([width, height])
    y = 786
    heading()
    return true
  }
  const paragraph = (value: string, size = 11, fontFace = font) => {
    for (const line of lines(value, fontFace, size, right - left)) {
      nextPageIfNeeded(16)
      draw(line, left, y, size, fontFace)
      y -= 15
    }
  }
  heading()
  paragraph(bill.business_name, 13, bold)
  paragraph('Internal non-fiscal business document', 10)
  y -= 20
  draw('BILL TO', left, y, 9, bold, muted)
  draw('ISSUED', 330, y, 9, bold, muted)
  draw(bill.kind === 'invoice' ? 'DUE' : 'VALID UNTIL', 435, y, 9, bold, muted)
  y -= 17
  draw(dateText(bill.issue_date), 330)
  draw(dateText(bill.due_date), 435)
  const address = bill.customer_address.replace(/\r\n?/g, '\n').split('\n')
    .map(line => line.trim()).filter(Boolean)
  const compactAddress = [...address.slice(0, 4), address.slice(4).join(' ')].filter(Boolean).join('\n')
  for (const line of lines([bill.customer_name, bill.customer_email, compactAddress].filter(Boolean).join('\n'), font, 11, 255)) {
    draw(line, left)
    y -= 15
  }
  y -= 20
  const tableHeader = () => {
    draw('DESCRIPTION', left, y, 9, bold, muted)
    drawRight('QTY', 315, 9, bold)
    drawRight('UNIT PRICE', 418, 9, bold)
    drawRight('AMOUNT', right, 9, bold)
    rule(y - 9)
    y -= 26
  }
  tableHeader()
  for (const item of bill.items) {
    const description = lines(item.description, font, 10, 232)
    if (nextPageIfNeeded(description.length * 14 + 12)) tableHeader()
    drawRight(String(item.quantity), 315, 10)
    drawRight(amountText(item.unitPrice, bill.currency), 418, 10)
    drawRight(amountText(item.quantity * item.unitPrice, bill.currency), right, 10)
    for (const line of description) {
      draw(line, left, y, 10)
      y -= 14
    }
    rule(y + 5)
    y -= 12
  }
  nextPageIfNeeded(100)
  y -= 4
  draw('Subtotal', 330)
  drawRight(amountText(bill.subtotal, bill.currency), right)
  y -= 20
  draw(bill.vat ? 'VAT (15.5%)' : 'VAT (not applied)', 330)
  drawRight(amountText(bill.tax, bill.currency), right)
  y -= 24
  draw(`Total · ${currencyLabel(bill.currency)}`, 330, y, 12, bold, green)
  drawRight(amountText(bill.total, bill.currency), right, 12, bold)
  y -= 28
  if (bill.notes) {
    paragraph('Notes', 12, bold)
    paragraph(bill.notes)
  }
  const pages = pdf.getPages()
  for (const [index, footerPage] of pages.entries()) {
    footerPage.drawText('BillPay Manager · Internal non-fiscal document', { x: left, y: 34, size: 9, font, color: muted })
    footerPage.drawText(`${index + 1} / ${pages.length}`, { x: right - 28, y: 34, size: 9, font, color: muted })
  }
  const issued = new Date(bill.issue_date + 'T00:00:00Z')
  pdf.setCreationDate(issued)
  pdf.setModificationDate(issued)
  pdf.setTitle(`${label} ${documentNumber(bill)}`)
  return pdf.save()
}
