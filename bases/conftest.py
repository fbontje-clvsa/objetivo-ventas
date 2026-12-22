"""Deja `ovbases` a mano de las pruebas, se corran desde donde se corran."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
