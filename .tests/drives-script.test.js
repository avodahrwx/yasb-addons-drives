// Runs drives.ps1 in Windows PowerShell 5.1, as YASB does, and checks the shape of what it prints on this PC
const test = require("node:test")
const assert = require("node:assert/strict")
const path = require("node:path")
const { spawnSync } = require("node:child_process")

const busTypes = ["Unknown", "SCSI", "ATAPI", "ATA", "1394", "SSA", "Fibre Channel", "USB", "RAID", "iSCSI", "SAS", "SATA",
    "SD", "MMC", "File Backed Virtual", "Storage Spaces", "NVMe", "SCM", "UFS"]
const script = path.join(__dirname, "..", "drives.ps1")

test("drives.ps1 prints this PC's disks and volumes", () => {
    const started = Date.now()
    const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script],
        { encoding: "utf8", timeout: 30000 })
    assert.equal(result.status, 0, result.stderr)
    assert.ok(Date.now() - started < 10000, "took longer than 10 seconds")

    const data = JSON.parse(result.stdout)
    assert.ok(Array.isArray(data.disks) && data.disks.length > 0)
    assert.ok(Array.isArray(data.volumes) && data.volumes.length > 0)
    for (const disk of data.disks) {
        assert.equal(typeof disk.number, "number")
        assert.equal(typeof disk.model, "string")
        assert.ok(["Healthy", "Warning", "Unhealthy", "Unknown"].includes(disk.health), disk.health)
        assert.ok(["HDD", "SSD", "SCM", "Unspecified"].includes(disk.mediaType), disk.mediaType)
        assert.ok(busTypes.includes(disk.busType), disk.busType)
        assert.ok(disk.size > 0)
    }
    const numbers = data.disks.map(disk => disk.number)
    for (const volume of data.volumes) {
        assert.match(volume.letter, /^[A-Z]$/)
        assert.ok(numbers.includes(volume.disk), `${volume.letter}: is on disk ${volume.disk}, which isn't listed`)
        assert.ok(volume.free <= volume.size)
    }
    assert.ok(data.volumes.some(volume => volume.letter === "C"))
})
