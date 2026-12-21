#!/bin/bash -e
# mavlink-router is not packaged in Debian.
rm -rf /tmp/mavlink-router
git clone --depth 1 --recurse-submodules --shallow-submodules --branch "${MAVLINK_ROUTER_REF:-v4}" \
  https://github.com/mavlink-router/mavlink-router /tmp/mavlink-router
cd /tmp/mavlink-router
meson setup build --buildtype=release --prefix=/usr -Dsystemdsystemunitdir=no
ninja -C build install
cd /
rm -rf /tmp/mavlink-router
apt-get purge -y git meson ninja-build pkg-config g++
apt-get autoremove -y
