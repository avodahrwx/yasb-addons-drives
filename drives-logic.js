// The rules behind the Drives widget: reading LibreHardwareMonitor's data.json, joining it with the disks and
// volumes drives.ps1 prints, judging each against the thresholds, and formatting the numbers.
// Plain JavaScript: QML imports it with `import "drives-logic.js" as Logic`, and Node loads it for the tests.

// Temperatures in °C, the rest in percent. NVMe drives use their own warning and critical temperatures when they
// report them.
var DEFAULT_THRESHOLDS = {
    nvmeWarnTemp: 70, nvmeCritTemp: 80,
    ssdWarnTemp: 60, ssdCritTemp: 70,
    hddWarnTemp: 50, hddCritTemp: 55,
    lifeWarn: 20, lifeCrit: 10,
    spareMargin: 10,
    usedWarn: 90, usedCrit: 95,
}

// LibreHardwareMonitor's sensor names, and what each reading is called here
var SENSORS = {
    "Composite Temperature": "temperature",
    "Temperature": "temperature",
    "Warning Temperature": "warningTemperature",
    "Critical Temperature": "criticalTemperature",
    "Life": "life",
    "Available Spare": "availableSpare",
    "Available Spare Threshold": "spareThreshold",
    "Power On Hours": "powerOnHours",
    "Data Written": "dataWrittenGB",
}

var SENSOR_KEYS = ["temperature", "warningTemperature", "criticalTemperature", "life", "availableSpare",
    "spareThreshold", "powerOnHours", "dataWrittenGB"]

var RANK = { ok: 0, warning: 1, critical: 2 }

function worse(a, b) {
    return RANK[b] > RANK[a] ? b : a
}

// The first number in a value such as "51.0 °C" or "97,0 %"
function numberIn(text) {
    var match = String(text === undefined || text === null ? "" : text).match(/-?\d+(?:[.,]\d+)?/)
    return match ? parseFloat(match[0].replace(",", ".")) : null
}

function parseLhm(root) {
    var drives = []

    // The first sensor of each name counts: on NVMe drives Composite Temperature comes before the others
    function collect(node, drive) {
        var children = node.Children || []
        for (var i = 0; i < children.length; i++) {
            var child = children[i]
            var key = child.SensorId ? SENSORS[child.Text] : undefined
            if (key && drive[key] === undefined) {
                var value = numberIn(child.Value)
                if (value !== null)
                    drive[key] = value
            }
            collect(child, drive)
        }
    }

    function visit(node) {
        var id = /^\/(nvme|ssd|hdd)\/(\d+)$/.exec(node.HardwareId || "")
        if (id) {
            var drive = { kind: id[1], index: Number(id[2]), model: String(node.Text || "").trim() }
            collect(node, drive)
            drives.push(drive)
            return
        }
        var children = node.Children || []
        for (var i = 0; i < children.length; i++)
            visit(children[i])
    }

    if (root && typeof root === "object")
        visit(root)
    return drives
}

function parseWindows(data) {
    return {
        disks: data && Array.isArray(data.disks) ? data.disks : [],
        volumes: data && Array.isArray(data.volumes) ? data.volumes : [],
    }
}

function normalized(model) {
    return String(model || "").trim().toLowerCase().replace(/\s+/g, " ")
}

function sameModel(a, b) {
    var x = normalized(a)
    var y = normalized(b)
    return x !== "" && y !== "" && (x === y || x.indexOf(y) >= 0 || y.indexOf(x) >= 0)
}

function kindOf(disk, match) {
    if (match)
        return match.kind
    if (disk.busType === "NVMe")
        return "nvme"
    if (disk.mediaType === "HDD")
        return "hdd"
    if (disk.mediaType === "SSD")
        return "ssd"
    return "other"
}

// LibreHardwareMonitor's drive number matched Windows' disk number on the PC this was written on, so that's tried
// first, checked against the model; then the model alone
function join(windows, lhmDrives) {
    var unused = lhmDrives.slice()
    var disks = windows.disks.map(function (disk) {
        var match = null
        for (var i = 0; i < unused.length && !match; i++)
            if (unused[i].index === disk.number && sameModel(unused[i].model, disk.model))
                match = unused[i]
        for (var j = 0; j < unused.length && !match; j++)
            if (sameModel(unused[j].model, disk.model))
                match = unused[j]
        if (match)
            unused.splice(unused.indexOf(match), 1)
        var sensors = {}
        if (match)
            SENSOR_KEYS.forEach(function (key) {
                if (match[key] !== undefined)
                    sensors[key] = match[key]
            })
        var volumes = windows.volumes.filter(function (volume) { return volume.disk === disk.number })
            .sort(function (a, b) { return a.letter < b.letter ? -1 : a.letter > b.letter ? 1 : 0 })
        return {
            number: disk.number, model: disk.model, mediaType: disk.mediaType, busType: disk.busType,
            health: disk.health, size: disk.size, kind: kindOf(disk, match), detailed: match !== null,
            sensors: sensors, volumes: volumes,
            system: volumes.some(function (volume) { return String(volume.letter).toUpperCase() === "C" }),
        }
    })
    return disks.sort(function (a, b) {
        return a.system !== b.system ? (a.system ? -1 : 1) : a.number - b.number
    })
}

function withDefaults(thresholds) {
    var result = {}
    for (var key in DEFAULT_THRESHOLDS)
        result[key] = thresholds && typeof thresholds[key] === "number" ? thresholds[key] : DEFAULT_THRESHOLDS[key]
    return result
}

function temperatureLimits(disk, t) {
    var s = disk.sensors
    if (disk.kind === "nvme")
        return {
            warning: s.warningTemperature > 0 ? s.warningTemperature : t.nvmeWarnTemp,
            critical: s.criticalTemperature > 0 ? s.criticalTemperature : t.nvmeCritTemp,
        }
    if (disk.kind === "hdd")
        return { warning: t.hddWarnTemp, critical: t.hddCritTemp }
    return { warning: t.ssdWarnTemp, critical: t.ssdCritTemp }
}

function evaluateDisk(disk, t) {
    var state = "ok"
    var reasons = []
    function flag(level, text) {
        state = worse(state, level)
        reasons.push({ level: level, text: text })
    }
    var s = disk.sensors || {}
    if (disk.health === "Unhealthy")
        flag("critical", "Windows reports the drive as unhealthy")
    else if (disk.health === "Warning")
        flag("warning", "Windows reports a problem with the drive")
    if (typeof s.temperature === "number") {
        var limits = temperatureLimits(disk, t)
        if (s.temperature >= limits.critical)
            flag("critical", "Temperature " + Math.round(s.temperature) + " °C, at or above " + limits.critical + " °C")
        else if (s.temperature >= limits.warning)
            flag("warning", "Temperature " + Math.round(s.temperature) + " °C, at or above " + limits.warning + " °C")
    }
    if (typeof s.life === "number") {
        if (s.life < t.lifeCrit)
            flag("critical", Math.round(s.life) + "% of its life left, below " + t.lifeCrit + "%")
        else if (s.life < t.lifeWarn)
            flag("warning", Math.round(s.life) + "% of its life left, below " + t.lifeWarn + "%")
    }
    if (typeof s.availableSpare === "number" && typeof s.spareThreshold === "number") {
        if (s.availableSpare <= s.spareThreshold)
            flag("critical", "Spare area " + s.availableSpare + "%, at or below the drive's " + s.spareThreshold + "% limit")
        else if (s.availableSpare < s.spareThreshold + t.spareMargin)
            flag("warning", "Spare area " + s.availableSpare + "%, close to the drive's " + s.spareThreshold + "% limit")
    }
    reasons.sort(function (a, b) { return RANK[b.level] - RANK[a.level] })
    return { state: state, reasons: reasons }
}

function usedPercent(volume) {
    return volume.size > 0 ? Math.round((volume.size - volume.free) / volume.size * 100) : 0
}

function evaluateVolume(volume, t) {
    var used = volume.size > 0 ? (volume.size - volume.free) / volume.size * 100 : 0
    var level = used >= t.usedCrit ? "critical" : used >= t.usedWarn ? "warning" : "ok"
    var reasons = level === "ok" ? [] : [{ level: level, text: volume.letter + ": is " + Math.round(used) + "% full" }]
    return { state: level, reasons: reasons }
}

function evaluate(disks, thresholds) {
    var t = withDefaults(thresholds)
    var state = "ok"
    var evaluated = disks.map(function (disk) {
        var status = evaluateDisk(disk, t)
        state = worse(state, status.state)
        var volumes = disk.volumes.map(function (volume) {
            var volumeStatus = evaluateVolume(volume, t)
            state = worse(state, volumeStatus.state)
            return Object.assign({}, volume, { status: volumeStatus, usedPercent: usedPercent(volume) })
        })
        return Object.assign({}, disk, { status: status, volumes: volumes })
    })
    return { state: state, disks: evaluated }
}

// The first reason at the report's worst level, for the tooltip
function firstReason(report) {
    if (report.state === "ok")
        return ""
    for (var i = 0; i < report.disks.length; i++) {
        var disk = report.disks[i]
        var all = disk.status.reasons.concat.apply(disk.status.reasons,
            disk.volumes.map(function (volume) { return volume.status.reasons }))
        for (var j = 0; j < all.length; j++)
            if (all[j].level === report.state)
                return all[j].text
    }
    return ""
}

function findVolume(disks, letter) {
    var wanted = String(letter || "").toUpperCase()
    for (var i = 0; i < disks.length; i++)
        for (var j = 0; j < disks[i].volumes.length; j++)
            if (String(disks[i].volumes[j].letter).toUpperCase() === wanted)
                return disks[i].volumes[j]
    return null
}

function barLabel(volume) {
    return volume ? volume.letter + ": " + volume.usedPercent + "%" : ""
}

// In 1024s, the way Explorer shows sizes: "941 GB", "1.8 TB"
function formatBytes(bytes) {
    var units = ["B", "KB", "MB", "GB", "TB", "PB"]
    var value = Math.max(0, Number(bytes) || 0)
    var unit = 0
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024
        unit++
    }
    var shown = value >= 100 || unit === 0 ? Math.round(value) : Math.round(value * 10) / 10
    return shown + " " + units[unit]
}

function plural(count, word) {
    return count + " " + word + (count === 1 ? "" : "s")
}

function formatHours(hours) {
    var whole = Math.max(0, Math.floor(hours))
    if (whole < 24)
        return plural(whole, "hour")
    var days = Math.floor(whole / 24)
    var years = Math.floor(days / 365)
    var rest = days % 365
    var parts = []
    if (years > 0)
        parts.push(plural(years, "year"))
    if (rest > 0 || years === 0)
        parts.push(plural(rest, "day"))
    return parts.join(" ")
}

// Drives count what they've written in 1000s, so this does too
function formatWritten(gigabytes) {
    return gigabytes >= 1000 ? Math.round(gigabytes / 100) / 10 + " TB" : Math.round(gigabytes) + " GB"
}

function describeKind(disk) {
    if (disk.kind === "nvme")
        return "NVMe SSD"
    if (disk.kind === "hdd")
        return disk.busType ? disk.busType + " HDD" : "HDD"
    if (disk.kind === "ssd")
        return disk.busType ? disk.busType + " SSD" : "SSD"
    return disk.busType || disk.mediaType || ""
}

function volumeName(volume) {
    return volume.label ? volume.letter + ": " + volume.label : volume.letter + ":"
}

function volumeText(volume) {
    return formatBytes(volume.free) + " free of " + formatBytes(volume.size)
}

function stateLabel(state) {
    return state === "critical" ? "Critical" : state === "warning" ? "Warning" : "Healthy"
}

// The readings a disk card shows, leaving out any the drive doesn't report
function readings(disk) {
    var s = disk.sensors || {}
    var list = []
    if (typeof s.temperature === "number")
        list.push({ label: "Temperature", value: Math.round(s.temperature) + " °C" })
    if (typeof s.life === "number")
        list.push({ label: "Life", value: Math.round(s.life) + "%" })
    if (typeof s.availableSpare === "number")
        list.push({ label: "Spare", value: Math.round(s.availableSpare) + "%" })
    if (typeof s.powerOnHours === "number")
        list.push({ label: "On for", value: formatHours(s.powerOnHours) })
    if (typeof s.dataWrittenGB === "number")
        list.push({ label: "Written", value: formatWritten(s.dataWrittenGB) })
    return list
}

// WCAG's relative luminance of a color with r, g and b from 0 to 1, as QML colors have them
function luminance(color) {
    function channel(value) {
        return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b)
}

// WCAG's contrast ratio between two colors, from 1 to 21
function contrast(first, second) {
    var a = luminance(first)
    var b = luminance(second)
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

// The theme's state color when it stands out enough from what's behind it, otherwise the fallback, a text color.
// minimum is WCAG's 4.5 for words and 3 for icons. A theme's warning color can be too light for text, like
// Catppuccin Latte's peach; then the word takes the text color, and the icon or tint around it still says warning
function readable(color, background, minimum, fallback) {
    return contrast(color, background) >= minimum ? color : fallback
}

if (typeof module !== "undefined")
    module.exports = {
        DEFAULT_THRESHOLDS, parseLhm, parseWindows, join, evaluate, firstReason, findVolume, barLabel, formatBytes,
        formatHours, formatWritten, describeKind, volumeName, volumeText, stateLabel, readings, luminance, contrast,
        readable,
    }
