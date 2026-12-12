"""Report file counts and logical megabytes as portfolio cleanup runs."""

import os
from pathlib import Path
import stat
import sys
import time


def clean_paths(paths):
    files = []
    directories = []

    def inventory(path):
        try:
            info = path.lstat()
        except FileNotFoundError:
            return
        if stat.S_ISDIR(info.st_mode):
            # Windows junctions can point outside the cleanup target.
            if not getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
                for child in path.iterdir():
                    inventory(child)
            directories.append(path)
        else:
            files.append((path, info.st_size))

    print('Scanning cleanup targets...', flush=True)
    for path in paths:
        inventory(Path(path))
    total = sum(size for _, size in files)
    removed = cleaned = 0

    def report(label):
        percent = cleaned / total if total else removed / len(files) if files else 1
        print(f'{label}: {removed:,}/{len(files):,} files | '
              f'{cleaned / 1_000_000:,.2f}/{total / 1_000_000:,.2f} MB '
              f'({percent:.1%})', flush=True)

    report('Cleanup')
    last_update = time.monotonic()
    try:
        for path, size in files:
            path.unlink()
            removed += 1
            cleaned += size
            now = time.monotonic()
            if now - last_update >= 0.5:
                report(str(path))
                last_update = now
        for directory in directories:
            directory.rmdir()
    except OSError:
        report('Cleanup interrupted')
        raise
    report('Cleanup complete')


if __name__ == '__main__':
    clean_paths(sys.argv[1:])
