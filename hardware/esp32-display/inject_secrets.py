Import("env")

import json
import os


def _quote(value):
    return '"' + str(value).replace("\\", "\\\\").replace('"', '\\"') + '"'


secrets_path = os.path.join(env.subst("$PROJECT_DIR"), "secrets.json")
build_dir = env.subst("$BUILD_DIR")
os.makedirs(build_dir, exist_ok=True)
secrets = {}
if os.path.exists(secrets_path):
    with open(secrets_path, "r", encoding="utf-8") as source:
        secrets = json.load(source)

wifi = secrets.get("wifi", {})
network = secrets.get("sitl", {})
dronecan = secrets.get("dronecan", {})
header_path = os.path.join(build_dir, "firmware_secrets.h")
with open(header_path, "w", encoding="utf-8") as header:
    header.write("#pragma once\n")
    header.write("#define ARDUDECK_WIFI_SSID " + _quote(wifi.get("ssid", "")) + "\n")
    header.write("#define ARDUDECK_WIFI_PASSWORD " + _quote(wifi.get("password", "")) + "\n")
    header.write("#define ARDUDECK_SITL_HOST " + _quote(network.get("host", "")) + "\n")
    header.write("#define ARDUDECK_SITL_PORT " + str(int(network.get("port", 5763))) + "\n")
    header.write("#define ARDUDECK_DRONECAN_NODE_ID " + str(int(dronecan.get("node_id", 125))) + "\n")
env.Append(CPPPATH=[build_dir])
