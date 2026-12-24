Import("env")

import os
import subprocess

# One image per chip, written at 0x0. The bootloader sits at 0x1000 on the ESP32 and S2 and at 0x0 on the others.
BOOTLOADER = {"esp32": "0x1000", "esp32s2": "0x1000", "esp32s3": "0x0", "esp32c3": "0x0", "esp32c6": "0x0"}


def merge_firmware(source, target, env):
    chip = env.BoardConfig().get("build.mcu", "esp32")
    packages = env.subst("$PROJECT_PACKAGES_DIR")
    build = env.subst("$BUILD_DIR")
    out_dir = os.path.join(env.subst("$PROJECT_DIR"), "images")
    os.makedirs(out_dir, exist_ok=True)
    out = os.path.join(out_dir, "ardudeck-mavlink-bridge-" + chip + ".bin")
    subprocess.check_call([
        env.subst("$PYTHONEXE"), os.path.join(packages, "tool-esptoolpy", "esptool.py"),
        "--chip", chip, "merge_bin", "--output", out,
        "--flash_mode", "dio", "--flash_freq", "40m" if chip == "esp32" else "80m", "--flash_size", "4MB",
        BOOTLOADER[chip], os.path.join(build, "bootloader.bin"),
        "0x8000", os.path.join(build, "partitions.bin"),
        "0xe000", os.path.join(packages, "framework-arduinoespressif32", "tools", "partitions", "boot_app0.bin"),
        "0x10000", os.path.join(build, "firmware.bin"),
    ])
    print("Merged " + out)


env.AddPostAction("$BUILD_DIR/${PROGNAME}.bin", merge_firmware)
