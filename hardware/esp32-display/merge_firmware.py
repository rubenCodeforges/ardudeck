Import("env")

import os
import subprocess


def merge_firmware(source, target, env):
    project_dir = env.subst("$PROJECT_DIR")
    build_dir = env.subst("$BUILD_DIR")
    package_dir = env.subst("$PROJECT_PACKAGES_DIR")
    python = env.subst("$PYTHONEXE")
    esptool = os.path.join(package_dir, "tool-esptoolpy", "esptool.py")
    framework = os.path.join(package_dir, "framework-arduinoespressif32")
    boot_app0 = os.path.join(framework, "tools", "partitions", "boot_app0.bin")
    output_dir = os.path.join(project_dir, "dist")
    board = env.BoardConfig()
    mcu = board.get("build.mcu", "esp32")
    if mcu == "esp32":
        chip, bootloader_offset = "esp32", "0x1000"
        output_name, flash_mode, flash_freq = "ardudeck-display-esp32.bin", "dio", "40m"
        flash_size = "4MB"
    elif mcu == "esp32c3":
        chip, bootloader_offset = "esp32c3", "0x0"
        output_name, flash_mode, flash_freq = "ardudeck-display-c3-supermini.bin", "qio", "80m"
        flash_size = board.get("upload.flash_size", "4MB")
    elif mcu == "esp32s3":
        chip, bootloader_offset = "esp32s3", "0x0"
        output_name, flash_mode, flash_freq = "ardudeck-display-xiao-s3.bin", "qio", "80m"
        flash_size = board.get("upload.flash_size", "8MB")
    else:
        raise RuntimeError("Unsupported firmware merge MCU: " + str(mcu))
    output_file = os.path.join(output_dir, output_name)
    os.makedirs(output_dir, exist_ok=True)
    command = [
        python,
        esptool,
        "--chip", chip,
        "merge_bin",
        "--output", output_file,
        "--flash_mode", flash_mode,
        "--flash_freq", flash_freq,
        "--flash_size", flash_size,
        bootloader_offset, os.path.join(build_dir, "bootloader.bin"),
        "0x8000", os.path.join(build_dir, "partitions.bin"),
        "0xe000", boot_app0,
        "0x10000", os.path.join(build_dir, "firmware.bin"),
    ]
    subprocess.check_call(command)
    print("Merged " + chip + " firmware image: " + output_file)


env.AddPostAction("$BUILD_DIR/${PROGNAME}.bin", merge_firmware)
