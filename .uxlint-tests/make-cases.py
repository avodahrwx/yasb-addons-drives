"""Writes the yasb-uxlint cases for Drives: its situations under YASB's default theme and Purrlescence, in dark and
light mode, on a top bar at 100%; then its first situation on the other edges, at 150% and 200%, on a fresh start, on
a small screen and on two bars.

    python .uxlint-tests/make-cases.py

Run it again before each run, as some fixtures hold times relative to now. Then render the cases on the screen with
the yasb-uxlint skill's runner, from a clone of yasb-uxlint beside this repository or the installed skill:

    python <yasb-uxlint skill>/scripts/run_cases.py --yasb <YASB> --cases .uxlint-tests/cases \
        --runs .uxlint-tests/out --full --title "Drives"

Each run goes in .uxlint-tests/out/runs/<date and time>, compared with the newest baseline, and
.uxlint-tests/out/latest.html opens its report. At a release, add --save-baseline <version>.

The Purrlescence cases need a clone of catelier beside this repository.

The cases and fixtures are written again on every run, and out/ holds the pictures: none of them are committed.
"""

import copy
import json
import shutil
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
PROJECTS = REPO.parent
CASES = HERE / "cases"
FIXTURES = HERE / "fixtures"
ADDON = "avodahrwx.drives"
# The yasb-uxlint skill's stand-in for an addon's script: prints fake-output.json from its folder
FAKE_SCRIPT = "../print-json.ps1"
# The other addons and the theme these cases use, from clones beside this repository
SIBLINGS = {"avodahrwx.prefs": "yasb-addons-prefs", "avodahrwx.displays": "yasb-addons-displays",
            "avodahrwx.drives": "yasb-addons-drives", "avodahrwx.tasks": "yasb-addons-tasks",
            "avodahrwx.purrlescence": "catelier/catelier/themes/avodahrwx.purrlescence"}
THEMES = ["default", "avodahrwx.purrlescence"]
SCHEMES = ["dark", "light"]
EDGES = ["top", "bottom", "left", "right"]
SCALES = [1.0, 1.5, 2.0]


def addon_path(addon_id: str) -> str:
    """An addon's folder as a case gives it, relative to the cases folder."""
    return "../.." if addon_id == ADDON else "../../../" + SIBLINGS[addon_id]


def write(name: str, data: object) -> str:
    """A fixture, as JSON unless it's text already, with its path as a case gives it."""
    path = FIXTURES / name
    path.write_text(data if isinstance(data, str) else json.dumps(data, indent=2, ensure_ascii=False) + "\n",
                    encoding="utf-8")
    return f"../fixtures/{name}"


def fake(addon: str, output: str) -> dict:
    """Swaps the addon's script, such as drives.ps1, for one that prints output."""
    script = addon.split(".", 1)[1] + ".ps1"
    return {f"{addon}/{script}": FAKE_SCRIPT, f"{addon}/fake-output.json": output}



def drives_state(kind: str) -> dict:
    """drives.ps1's output, from the real one in Drives' own test fixtures, changed for the situation."""
    source = PROJECTS / SIBLINGS["avodahrwx.drives"] if ADDON != "avodahrwx.drives" else REPO
    state = json.loads((source / ".tests" / "fixtures" / "windows-drives.json").read_text(encoding="utf-8"))
    if kind == "warning":
        state["disks"][0]["health"] = "Warning"
        state["volumes"][0]["free"] = state["volumes"][0]["size"] // 50
    elif kind == "critical":
        state["disks"][1]["health"] = "Unhealthy"
    elif kind == "one":
        state["disks"] = state["disks"][:1]
        state["volumes"] = [v for v in state["volumes"] if v["disk"] == state["disks"][0]["number"]]
    elif kind == "five":
        for number in range(3, 5):
            disk = dict(state["disks"][0], number=number + 10, model=f"Fake Disk {number}")
            state["disks"].append(disk)
            state["volumes"].append({"letter": chr(ord("H") + number), "label": f"Data {number}",
                                     "size": disk["size"], "free": disk["size"] // 3, "disk": disk["number"]})
    return state


LHM_OFF = {"settings": {"avodahrwx.drives": {"lhmUrl": "http://127.0.0.1:9/data.json"}}}

LHM_PORT = 18085

SITUATIONS = {"healthy-lhm": "Healthy drives, with LibreHardwareMonitor",
              "healthy-no-lhm": "Healthy drives, without LibreHardwareMonitor",
              "warning-nearly-full": "A drive warning, and one nearly full", "critical": "A drive failing",
              "one-disk": "One drive", "five-disks": "Five drives", "prefs-levels": "Warning levels set in Prefs"}


def matrix() -> dict:
    drives_ok = write("drives-healthy.json", drives_state("healthy"))
    lhm_on = {"settings": {ADDON: {"lhmUrl": f"http://127.0.0.1:{LHM_PORT}/data.json"}},
              "serve": [{"port": LHM_PORT, "routes": {"/data.json": "../../.tests/fixtures/lhm-data.json"}}]}
    cards_have_settings = {"widget": ADDON, "equals": True, "eval": (
        "Array.from(cards.children).filter(card => card.disk !== undefined)"
        ".every(card => card.settings !== null && card.settings !== undefined)")}

    def state(name: str, kind: str) -> dict:
        return fake(ADDON, write(f"drives-{name}.json", drives_state(kind)))

    return {
        "open": ADDON, "widgets": [ADDON], "wait": 5000, "expect": [cards_have_settings],
        "variants": {
            "healthy-lhm": {"replace": fake(ADDON, drives_ok)} | lhm_on,
            "healthy-no-lhm": {"replace": fake(ADDON, drives_ok)} | LHM_OFF,
            "warning-nearly-full": {"replace": state("warning", "warning")} | lhm_on,
            "critical": {"replace": state("critical", "critical")} | LHM_OFF,
            "one-disk": {"replace": state("one", "one")} | LHM_OFF,
            "five-disks": {"replace": state("five", "five")} | LHM_OFF,
            "prefs-levels": {"replace": fake(ADDON, drives_ok),
                             "files": {"local/YASB/data/avodahrwx.prefs/config.json": write(
                                 "prefs-drives.json", {"avodahrwx.drives": {"usedWarn": 50, "usedCrit": 60}})},
                             "expect": [cards_have_settings, {"widget": ADDON, "equals": True,
                                        "eval": "resolved.usedWarn === 50 && resolved.usedCrit === 60"}]} | LHM_OFF,
        },
    }


def case_for(matrix: dict, variant: str, theme: str, scheme: str, edge: str, scale: float, revision: int) -> dict:
    part = copy.deepcopy(matrix["variants"][variant])
    theme = part.pop("theme", theme)
    case = {key: copy.deepcopy(value) for key, value in matrix.items() if key != "variants"}
    for key, value in part.items():
        case[key] = case.get(key, []) + value if key == "expect" else value
    case["addons"] = {addon_id: addon_path(addon_id) for addon_id in case["widgets"]}
    if theme != "default":
        case["addons"][theme] = addon_path(theme)
    tag = "default" if theme == "default" else "purr"
    short = ADDON.split(".", 1)[1]
    case["situation"] = SITUATIONS.get(variant, variant.replace("-", " "))
    case.update(name=f"{short}-{variant}-{tag}-{scheme}-{edge}-{int(scale * 100)}-r{revision}", theme=theme,
                scheme=scheme, edge=edge, scale=scale, revision=revision)
    return case


def expand(matrix: dict) -> list[dict]:
    variants = list(matrix["variants"])
    cases = [case_for(matrix, variant, theme, scheme, "top", 1.0, 1)
             for variant in variants for theme in THEMES for scheme in SCHEMES]
    first = variants[0]
    cases += [case_for(matrix, first, "default", "dark", edge, 1.0, 1) for edge in EDGES[1:]]
    cases += [case_for(matrix, first, "default", "dark", "top", scale, 1) for scale in SCALES[1:]]
    cases.append(case_for(matrix, first, "default", "dark", "top", 1.0, 0))
    # A laptop at 150%, and two bars, each once
    small = case_for(matrix, first, "default", "dark", "top", 1.5, 1)
    small.update(name=small["name"].replace(f"-{first}-", f"-{first}-small-screen-", 1),
                 situation=small["situation"] + ", on a 1366 x 768 screen", screen={"width": 1366, "height": 768})
    two = case_for(matrix, first, "default", "dark", "top", 1.0, 1)
    two.update(name=two["name"].replace(f"-{first}-", f"-{first}-two-bars-", 1),
               situation=two["situation"] + ", on two bars", bars=2)
    cases += [small, two]
    unique = {case["name"]: case for case in cases}
    return list(unique.values())


def main() -> None:
    for folder in (CASES, FIXTURES):
        shutil.rmtree(folder, ignore_errors=True)
        folder.mkdir()
    cases = expand(matrix())
    for case in cases:
        (CASES / f"{case['name']}.json").write_text(json.dumps(case, indent=2, ensure_ascii=False) + "\n",
                                                    encoding="utf-8")
    print(f"{len(cases)} cases in {CASES}")


if __name__ == "__main__":
    main()
