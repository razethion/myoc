import {CHART_PAD, type ChartCharacter, type ChartLayout, type ChartLayoutItem, formatHeight, gridLines, LABEL_ROW_HEIGHT} from './layout'

const EXPORT_SCALE = 2
const EXPORT_LABEL_HEIGHT = 34

function loadExportImage(character: ChartCharacter): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const image = new Image()
        image.onload = () => resolve(image)
        image.onerror = () => reject(new Error(`Could not load ${character.name}.`))
        image.crossOrigin = 'anonymous'
        image.src = character.image.url
    })
}

function drawExportBackground(context: CanvasRenderingContext2D, width: number, height: number): void {
    context.fillStyle = '#000'
    context.fillRect(0, 0, width, height)
    context.lineWidth = 1
    context.strokeStyle = 'rgba(255, 255, 255, 0.06)'
    for (let x = 0.5; x < width; x += 64) {
        context.beginPath()
        context.moveTo(x, 0)
        context.lineTo(x, height)
        context.stroke()
    }
    context.strokeStyle = 'rgba(255, 255, 255, 0.05)'
    for (let y = 0.5; y < height; y += 64) {
        context.beginPath()
        context.moveTo(0, y)
        context.lineTo(width, y)
        context.stroke()
    }
}

function drawExportGrid(context: CanvasRenderingContext2D, layout: ChartLayout, width: number, height: number): void {
    context.textBaseline = 'middle'
    context.font = '800 12px Trebuchet MS, Verdana, sans-serif'
    gridLines(layout.chartMax).forEach((line) => {
        const y = height - (CHART_PAD + line.meters * layout.pxPerMeter)
        context.strokeStyle = 'rgba(255, 255, 255, 0.72)'
        context.lineWidth = 1
        context.beginPath()
        context.moveTo(0, y + 0.5)
        context.lineTo(width, y + 0.5)
        context.stroke()
        const labelWidth = Math.max(42, context.measureText(line.label).width + 14)
        context.fillStyle = 'rgba(0, 0, 0, 0.86)'
        context.fillRect(0, y - 9, labelWidth, 18)
        context.fillStyle = '#fff'
        context.fillText(line.label, 7, y)
    })
}

function drawExportVirtualFoot(context: CanvasRenderingContext2D, item: ChartLayoutItem, height: number): void {
    if (item.virtualFootGap <= 0) return
    const gapHeight = item.virtualFootGap + item.imageHeight / 2
    const gapWidth = Math.max(8, Math.min(38, item.imageWidth * 0.44))
    const x = item.left + item.imageWidth / 2 - gapWidth / 2
    const y = height - CHART_PAD - gapHeight
    const gradient = context.createLinearGradient(0, y, 0, y + gapHeight)
    gradient.addColorStop(0, 'rgba(255, 255, 255, 0.08)')
    gradient.addColorStop(1, 'rgba(255, 255, 255, 0)')
    context.fillStyle = gradient
    context.fillRect(x, y, gapWidth, gapHeight)
    context.setLineDash([5, 5])
    context.strokeStyle = 'rgba(255, 255, 255, 0.32)'
    context.lineWidth = 1
    context.beginPath()
    context.moveTo(x + 0.5, y)
    context.lineTo(x + 0.5, y + gapHeight)
    context.moveTo(x + gapWidth - 0.5, y)
    context.lineTo(x + gapWidth - 0.5, y + gapHeight)
    context.stroke()
    context.setLineDash([])
}

function drawRoundedRect(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number): void {
    const safeRadius = Math.min(radius, width / 2, height / 2)
    context.beginPath()
    context.moveTo(x + safeRadius, y)
    context.lineTo(x + width - safeRadius, y)
    context.quadraticCurveTo(x + width, y, x + width, y + safeRadius)
    context.lineTo(x + width, y + height - safeRadius)
    context.quadraticCurveTo(x + width, y + height, x + width - safeRadius, y + height)
    context.lineTo(x + safeRadius, y + height)
    context.quadraticCurveTo(x, y + height, x, y + height - safeRadius)
    context.lineTo(x, y + safeRadius)
    context.quadraticCurveTo(x, y, x + safeRadius, y)
    context.closePath()
}

function drawExportLabels(context: CanvasRenderingContext2D, layout: ChartLayout, width: number, chartHeight: number): void {
    const labelHeight = layout.labelRows * LABEL_ROW_HEIGHT
    context.fillStyle = '#111'
    context.fillRect(0, chartHeight, width, labelHeight)
    layout.items
        .map((item, index) => ({item, index}))
        .sort((a, b) => a.item.layer - b.item.layer || a.index - b.index)
        .forEach(({item}) => {
            const anchorX = item.labelLeft + item.labelAnchorX
            const labelY = chartHeight + item.labelTop
            context.strokeStyle = 'rgba(255, 255, 255, 0.46)'
            context.lineWidth = 1
            context.beginPath()
            context.moveTo(anchorX + 0.5, chartHeight)
            context.lineTo(anchorX + 0.5, labelY)
            context.stroke()

            drawRoundedRect(context, item.labelLeft, labelY, item.labelWidth, EXPORT_LABEL_HEIGHT, 4)
            context.fillStyle = 'rgba(0, 0, 0, 0.68)'
            context.fill()
            context.strokeStyle = 'rgba(255, 255, 255, 0.26)'
            context.stroke()

            context.textAlign = 'center'
            context.textBaseline = 'middle'
            context.fillStyle = '#fff'
            context.font = '800 13px Trebuchet MS, Verdana, sans-serif'
            context.fillText(item.character.name, item.labelLeft + item.labelWidth / 2, labelY + 11, item.labelWidth - 12)
            context.fillStyle = 'rgba(255, 255, 255, 0.62)'
            context.font = '800 12px Trebuchet MS, Verdana, sans-serif'
            context.fillText(
                formatHeight(item.character.heightMeters),
                item.labelLeft + item.labelWidth / 2,
                labelY + 24,
                item.labelWidth - 12,
            )
        })
    context.textAlign = 'start'
}

function drawExportWatermark(context: CanvasRenderingContext2D, width: number, height: number): void {
    const label = 'myoc.art'
    context.font = '800 13px Trebuchet MS, Verdana, sans-serif'
    context.textBaseline = 'middle'
    const textWidth = context.measureText(label).width
    const boxWidth = textWidth + 18
    const boxHeight = 24
    const x = width - boxWidth - 12
    const y = height - boxHeight - 12
    context.fillStyle = 'rgba(0, 0, 0, 0.56)'
    context.fillRect(x, y, boxWidth, boxHeight)
    context.fillStyle = 'rgba(255, 255, 255, 0.72)'
    context.fillText(label, x + 9, y + boxHeight / 2)
}

function downloadCanvasPng(canvas: HTMLCanvasElement): void {
    canvas.toBlob((blob) => {
        if (!blob) return
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = 'myoc-size-chart.png'
        document.body.appendChild(link)
        link.click()
        link.remove()
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    }, 'image/png')
}

/**
 * Renders the current chart to a PNG via canvas.
 *
 * Canvas rasterization is a browser API with no Svelte equivalent; this module keeps that work out of
 * the component. The component passes the same layout it renders, so the export matches the screen.
 */
export async function exportSizeChartPng(layout: ChartLayout, plotWidth: number, plotHeight: number): Promise<void> {
    const width = Math.max(320, Math.round(plotWidth || 900))
    const chartHeight = Math.max(320, Math.round(plotHeight || 640))
    const labelHeight = layout.labelRows * LABEL_ROW_HEIGHT
    const height = chartHeight + labelHeight
    const dpr = EXPORT_SCALE
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas unavailable.')
    context.scale(dpr, dpr)
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    drawExportBackground(context, width, chartHeight)
    drawExportGrid(context, layout, width, chartHeight)
    const orderedItems = layout.items
        .map((item, index) => ({item, index}))
        .sort((a, b) => a.item.layer - b.item.layer || a.index - b.index)
        .map((entry) => entry.item)
    for (const item of orderedItems) {
        const image = await loadExportImage(item.character)
        drawExportVirtualFoot(context, item, chartHeight)
        const imageY = chartHeight - CHART_PAD - item.imageBottomOffset - item.imageHeight
        if (item.flipped) {
            context.save()
            context.translate(item.left + item.imageWidth / 2, 0)
            context.scale(-1, 1)
            context.drawImage(image, -item.imageWidth / 2, imageY, item.imageWidth, item.imageHeight)
            context.restore()
        } else {
            context.drawImage(image, item.left, imageY, item.imageWidth, item.imageHeight)
        }
    }
    drawExportWatermark(context, width, chartHeight)
    drawExportLabels(context, layout, width, chartHeight)
    downloadCanvasPng(canvas)
}
