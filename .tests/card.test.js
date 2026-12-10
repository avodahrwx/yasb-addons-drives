// The disk cards get the widget's settings however YASB loaded Drives.qml. After its file changes while YASB runs,
// YASB loads it again under "?revision=N", and a card that named the widget's Settings type got nothing: white, square
// and without padding or usage bars. Needs a YASB source checkout with its packages in .venv: YASB_SOURCE, or yasb
// next to this repository, or ~/src/yasb. Without one, the probe tests are skipped.
const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { spawnSync } = require("node:child_process")

const repo = path.join(__dirname, "..")
const yasbSource = process.env.YASB_SOURCE
    ?? [path.join(repo, "..", "yasb"), path.join(os.homedir(), "src", "yasb")].find(folder => fs.existsSync(folder))
    ?? path.join(repo, "..", "yasb")
const python = path.join(yasbSource, ".venv", "Scripts", "python.exe")
const skip = fs.existsSync(python) ? false : `no YASB checkout at ${yasbSource}`

function probe(revision) {
    const result = spawnSync(python, [path.join(__dirname, "probe_card.py"), yasbSource, repo, String(revision)],
        { encoding: "utf8", timeout: 120000 })
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout.trim().split("\n").pop())
}

test("a card gets the widget's settings when YASB first loads Drives.qml", { skip }, () => {
    assert.deepEqual(probe(0), { settings: true, radius: 8 })
})

test("a card still gets them after YASB loads Drives.qml again under a revision URL", { skip }, () => {
    assert.deepEqual(probe(1), { settings: true, radius: 8 })
    assert.deepEqual(probe(2), { settings: true, radius: 8 })
})

test("no QML file types a property with a component from another file", () => {
    // Such a type stops matching after YASB loads that file again under a revision URL
    for (const file of fs.readdirSync(repo).filter(name => name.endsWith(".qml"))) {
        const text = fs.readFileSync(path.join(repo, file), "utf8")
        const found = text.match(/property\s+[A-Z]\w*\.[A-Z]\w*\s+\w+/g) ?? []
        assert.deepEqual(found, [], `${file} types a property with another file's component`)
    }
})
