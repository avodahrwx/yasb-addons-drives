"""Loads Drives.qml as YASB does, under a revision URL when given one, and prints what a DiskCard gets from it.

python probe_card.py <YASB source checkout> <Drives folder> <revision>

YASB loads a widget again under "?revision=N" after its file changes while YASB runs. The output, as JSON, says
whether the card got the widget's settings and its corner radius. Run it with the checkout's own Python.
"""
import json
import os
import shutil
import sys
import tempfile

yasb, source, revision = sys.argv[1], sys.argv[2], int(sys.argv[3])
sys.path.insert(0, os.path.join(yasb, "src"))
os.environ["QT_QPA_PLATFORM"] = "offscreen"
from PyQt6.QtCore import QUrl  # noqa: E402
from PyQt6.QtGui import QGuiApplication  # noqa: E402
from PyQt6.QtQml import QQmlComponent, QQmlEngine  # noqa: E402
from PyQt6.QtQuick import QQuickItem  # noqa: E402, F401  # so the items come back as QQuickItem
from core.qml_types import register_qml_types  # noqa: E402  # type: ignore
from settings import QML_IMPORT_PATH  # noqa: E402  # type: ignore

folder = os.path.join(tempfile.mkdtemp(), "avodahrwx.drives")
shutil.copytree(source, folder, ignore=shutil.ignore_patterns(".*"))
path = os.path.join(folder, "Drives.qml")
text = open(path, encoding="utf-8").read().replace("required property BarBase bar", "required property Item bar")
open(path, "w", encoding="utf-8").write(text)
with open(os.path.join(folder, "..", "Bar.qml"), "w") as f:
    f.write('import QtQuick\nimport Yasb.Themes\nItem {\n    property Theme theme: Theme {}\n    property string edge: "top"\n}\n')

app = QGuiApplication([])
register_qml_types()
engine = QQmlEngine()
engine.addImportPath(QML_IMPORT_PATH)

def make(url, props):
    c = QQmlComponent(engine, url)
    o = c.createWithInitialProperties(props)
    if o is None:
        sys.exit("\n".join(e.toString() for e in c.errors()))
    return o

bar = make(QUrl.fromLocalFile(os.path.join(folder, "..", "Bar.qml")), {})
url = QUrl.fromLocalFile(path)
if revision:
    url.setQuery(f"revision={revision}")
drives = make(url, {"bar": bar})
settings = drives.property("settings")
card = make(QUrl.fromLocalFile(os.path.join(folder, "DiskCard.qml")),
            {"disk": {"model": "Test", "status": {"state": "ok", "reasons": []}, "volumes": []},
             "settings": settings, "theme": bar.property("theme")})
print(json.dumps({"settings": card.property("settings") is not None, "radius": card.property("radius")}))
