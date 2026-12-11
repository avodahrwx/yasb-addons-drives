const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")

const logic = require(path.join(__dirname, "..", "drives-logic.js"))
const fixture = name => JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", name), "utf8"))
const windows = logic.parseWindows(fixture("windows-drives.json"))
const lhm = logic.parseLhm(fixture("lhm-data.json"))

function disk(overrides) {
    return {
        number: 0, model: "Test", mediaType: "SSD", busType: "SATA", health: "Healthy", size: 1e12, kind: "ssd",
        detailed: true, sensors: {}, volumes: [], system: false, ...overrides,
    }
}

test("LibreHardwareMonitor: the three drives and their readings, not the CPU", () => {
    assert.deepEqual(lhm.map(drive => `${drive.kind}/${drive.index}`), ["nvme/2", "ssd/0", "hdd/1"])
    const [nvme, ssd, hdd] = lhm
    assert.equal(nvme.model, "Samsung SSD 990 PRO 2TB")
    assert.equal(nvme.temperature, 51)
    assert.equal(nvme.warningTemperature, 81)
    assert.equal(nvme.criticalTemperature, 84)
    assert.equal(nvme.life, 97)
    assert.equal(nvme.availableSpare, 100)
    assert.equal(nvme.spareThreshold, 10)
    assert.equal(nvme.powerOnHours, 15218)
    assert.equal(nvme.dataWrittenGB, 39591)
    assert.equal(ssd.model, "Samsung SSD 860 EVO 1TB")
    assert.equal(ssd.temperature, 43)
    assert.equal(hdd.life, undefined)
    assert.equal(hdd.powerOnHours, 85319)
})

test("parseLhm and parseWindows take bad input quietly", () => {
    assert.deepEqual(logic.parseLhm(null), [])
    assert.deepEqual(logic.parseLhm({}), [])
    assert.deepEqual(logic.parseWindows(null), { disks: [], volumes: [] })
})

test("join: each disk gets its readings and volumes, system disk first", () => {
    const disks = logic.join(windows, lhm)
    assert.deepEqual(disks.map(d => d.number), [2, 0, 1])
    assert.equal(disks[0].system, true)
    assert.equal(disks[0].kind, "nvme")
    assert.equal(disks[0].sensors.temperature, 51)
    assert.deepEqual(disks[0].volumes.map(v => v.letter), ["C"])
    assert.equal(disks[1].kind, "ssd")
    assert.deepEqual(disks[1].volumes.map(v => v.letter), ["G"])
    assert.equal(disks[2].kind, "hdd")
    assert.equal(disks[2].sensors.powerOnHours, 85319)
    assert.ok(disks.every(d => d.detailed))
})

test("join: without LibreHardwareMonitor, Windows data only", () => {
    const disks = logic.join(windows, [])
    assert.deepEqual(disks.map(d => d.kind), ["nvme", "ssd", "hdd"])
    assert.ok(disks.every(d => !d.detailed && Object.keys(d.sensors).length === 0))
})

test("join: a model match wins when the numbers disagree", () => {
    const moved = lhm.map(drive => ({ ...drive, index: drive.index + 10 }))
    const disks = logic.join(windows, moved)
    assert.equal(disks[0].sensors.temperature, 51)
    assert.equal(disks[2].sensors.powerOnHours, 85319)
})

test("evaluate: this PC's drives are healthy", () => {
    const report = logic.evaluate(logic.join(windows, lhm))
    assert.equal(report.state, "ok")
    assert.deepEqual(report.disks[0].volumes[0].usedPercent, 49)
    assert.equal(logic.firstReason(report), "")
})

test("temperatures: the NVMe drive's own limits, otherwise the defaults by type", () => {
    const nvme = disk({ kind: "nvme", sensors: { temperature: 81, warningTemperature: 81, criticalTemperature: 84 } })
    const [checked] = logic.evaluate([nvme]).disks
    assert.equal(checked.status.state, "warning")
    assert.equal(checked.status.reasons[0].text, "Temperature 81 °C, at or above 81 °C")

    assert.equal(logic.evaluate([disk({ kind: "nvme", sensors: { temperature: 80 } })]).state, "critical")
    assert.equal(logic.evaluate([disk({ kind: "ssd", sensors: { temperature: 60 } })]).state, "warning")
    assert.equal(logic.evaluate([disk({ kind: "ssd", sensors: { temperature: 59 } })]).state, "ok")
    assert.equal(logic.evaluate([disk({ kind: "hdd", sensors: { temperature: 55 } })]).state, "critical")
    assert.equal(logic.evaluate([disk({ kind: "hdd", sensors: { temperature: 50 } })]).state, "warning")
})

test("life, spare and Windows' health", () => {
    assert.equal(logic.evaluate([disk({ sensors: { life: 19 } })]).state, "warning")
    assert.equal(logic.evaluate([disk({ sensors: { life: 9 } })]).state, "critical")
    assert.equal(logic.evaluate([disk({ sensors: { life: 20 } })]).state, "ok")
    assert.equal(logic.evaluate([disk({ sensors: { availableSpare: 15, spareThreshold: 10 } })]).state, "warning")
    assert.equal(logic.evaluate([disk({ sensors: { availableSpare: 10, spareThreshold: 10 } })]).state, "critical")
    assert.equal(logic.evaluate([disk({ health: "Warning" })]).state, "warning")
    assert.equal(logic.evaluate([disk({ health: "Unhealthy" })]).state, "critical")
})

test("hours and data written never warn", () => {
    assert.equal(logic.evaluate([disk({ sensors: { powerOnHours: 200000, dataWrittenGB: 900000 } })]).state, "ok")
})

test("volumes: 90% full warns, 95% is critical, and custom thresholds apply", () => {
    const volume = used => ({ letter: "D", label: "", size: 100, free: 100 - used, disk: 0 })
    assert.equal(logic.evaluate([disk({ volumes: [volume(89)] })]).state, "ok")
    assert.equal(logic.evaluate([disk({ volumes: [volume(90)] })]).state, "warning")
    const full = logic.evaluate([disk({ volumes: [volume(96)] })])
    assert.equal(full.state, "critical")
    assert.equal(logic.firstReason(full), "D: is 96% full")
    assert.equal(logic.evaluate([disk({ volumes: [volume(80)] })], { usedWarn: 75 }).state, "warning")
})

test("the worst reason comes first", () => {
    const report = logic.evaluate([disk({ sensors: { life: 15 } }), disk({ number: 1, health: "Unhealthy" })])
    assert.equal(logic.firstReason(report), "Windows reports the drive as unhealthy")
})

test("formatting", () => {
    assert.equal(logic.formatBytes(1010112471040), "941 GB")
    assert.equal(logic.formatBytes(1999203463168), "1.8 TB")
    assert.equal(logic.formatBytes(1000202039296), "932 GB")
    assert.equal(logic.formatBytes(512), "512 B")
    assert.equal(logic.formatHours(15218), "1 year 269 days")
    assert.equal(logic.formatHours(85319), "9 years 269 days")
    assert.equal(logic.formatHours(8760), "1 year")
    assert.equal(logic.formatHours(30), "1 day")
    assert.equal(logic.formatHours(5), "5 hours")
    assert.equal(logic.formatWritten(39591), "39.6 TB")
    assert.equal(logic.formatWritten(512), "512 GB")
    assert.equal(logic.stateLabel("warning"), "Warning")
})

test("names, labels and readings", () => {
    const disks = logic.evaluate(logic.join(windows, lhm)).disks
    assert.equal(logic.describeKind(disks[0]), "NVMe SSD")
    assert.equal(logic.describeKind(disks[1]), "SATA SSD")
    assert.equal(logic.describeKind(disks[2]), "SATA HDD")
    const c = logic.findVolume(disks, "c")
    assert.equal(logic.volumeName(c), "C:")
    assert.equal(logic.volumeName(logic.findVolume(disks, "G")), "G: Games")
    assert.equal(logic.volumeText(c), "941 GB free of 1.8 TB")
    assert.equal(logic.barLabel(c), "C: 49%")
    assert.equal(logic.findVolume(disks, "Q"), null)
    assert.deepEqual(logic.readings(disks[0]), [
        { label: "Temperature", value: "51 °C" },
        { label: "Life", value: "97%" },
        { label: "Spare", value: "100%" },
        { label: "On for", value: "1 year 269 days" },
        { label: "Written", value: "39.6 TB" },
    ])
    assert.deepEqual(logic.readings(disks[2]).map(r => r.label), ["Temperature", "On for"])
})

function hex(value) {
    return { r: parseInt(value.slice(1, 3), 16) / 255, g: parseInt(value.slice(3, 5), 16) / 255,
        b: parseInt(value.slice(5, 7), 16) / 255 }
}

test("contrast matches WCAG's ratios", () => {
    assert.equal(Math.round(logic.contrast(hex("#000000"), hex("#ffffff")) * 100) / 100, 21)
    assert.equal(logic.contrast(hex("#777777"), hex("#777777")), 1)
    // Catppuccin Latte's peach on its mantle, which is too light for text
    assert.equal(Math.round(logic.contrast(hex("#fe640b"), hex("#e6e9ef")) * 100) / 100, 2.45)
})

test("readable keeps a state color that stands out, and falls back for one that doesn't", () => {
    const text = hex("#4c4f69")
    const mantle = hex("#e6e9ef")
    assert.equal(logic.readable(hex("#fe640b"), mantle, 4.5, text), text)
    assert.equal(logic.readable(hex("#fe640b"), mantle, 3, text), text)
    const red = hex("#d20f39")
    assert.equal(logic.readable(red, mantle, 3, text), red)
    assert.equal(logic.readable(red, mantle, 4.5, text), text)
    const darkRed = hex("#ff6464")
    assert.equal(logic.readable(darkRed, hex("#202020"), 4.5, hex("#ffffff")), darkRed)
})

test("resolveSettings takes valid Prefs values, else the widget's own, else the defaults", () => {
    const own = logic.ownSettings({ ...logic.SETTING_DEFAULTS, barVolume: "d", updateInterval: 120000,
        popupInterval: 5000, lhmUrl: "http://localhost:9000/data.json", usedWarn: 85 })
    assert.equal(own.updateSeconds, 120)
    assert.equal(own.lhmPort, 9000)
    const resolved = logic.resolveSettings({ usedWarn: "high", usedCrit: 97, popupSeconds: 0.2, barVolume: "e:" }, own)
    assert.equal(resolved.barVolume, "E")
    assert.equal(resolved.usedWarn, 85)
    assert.equal(resolved.usedCrit, 97)
    assert.equal(resolved.popupSeconds, 1)
    assert.equal(resolved.updateSeconds, 120)
    assert.equal(logic.resolveSettings({ barVolume: "not a letter" }, {}).barVolume, "C")
})

test("resolveSettings keeps each critical level past its warning level", () => {
    const resolved = logic.resolveSettings({ ssdWarnTemp: 75, ssdCritTemp: 65, usedWarn: 96, lifeWarn: 15,
        lifeCrit: 30 }, {})
    assert.equal(resolved.ssdCritTemp, 75)
    assert.equal(resolved.usedCrit, 96)
    assert.equal(resolved.lifeCrit, 15)
})

test("lhmAddress keeps the widget's own address until Prefs sets the switch or the port", () => {
    const own = "http://192.168.1.5:8085/data.json"
    const resolved = logic.resolveSettings({ lhmPort: 9001 }, {})
    assert.equal(logic.lhmAddress({}, own, resolved), own)
    assert.equal(logic.lhmAddress({ lhmPort: 9001 }, own, resolved), "http://localhost:9001/data.json")
    assert.equal(logic.lhmAddress({ lhm: false }, own, logic.resolveSettings({ lhm: false }, {})), "")
})

test("volumeChoices lists each letter once, in order, and a chosen one that's missing", () => {
    const disks = [{ volumes: [{ letter: "D", label: "Data" }, { letter: "C", label: "" }] }, { volumes: [{ letter: "D" }] }]
    assert.deepEqual(logic.volumeChoices(disks, "C", "not found").map(choice => choice.label), ["C:", "D: Data"])
    assert.deepEqual(logic.volumeChoices(disks, "Z", "not found")[0], { value: "Z", label: "Z: (not found)" })
})
