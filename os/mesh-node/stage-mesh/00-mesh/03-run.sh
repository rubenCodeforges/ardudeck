#!/bin/bash -e
FILES="${BASE_DIR}/files"

install -m 755 "${FILES}/ardudeck-mesh-setup" "${ROOTFS_DIR}/usr/local/sbin/ardudeck-mesh-setup"
install -m 644 "${FILES}/ardudeck-mesh.service" "${ROOTFS_DIR}/etc/systemd/system/"
install -m 644 "${FILES}/mavlink-router.service" "${ROOTFS_DIR}/etc/systemd/system/"
install -m 644 "${FILES}/ardudeck-agent.service" "${ROOTFS_DIR}/etc/systemd/system/"
install -m 644 "${FILES}/ardudeck-mesh-reload.path" "${FILES}/ardudeck-mesh-reload.service" "${ROOTFS_DIR}/etc/systemd/system/"
for unit in babeld.service wg-quick@wg0.service; do
  install -d "${ROOTFS_DIR}/etc/systemd/system/${unit}.d"
  install -m 644 "${FILES}/override/after-mesh.conf" "${ROOTFS_DIR}/etc/systemd/system/${unit}.d/"
done
install -m 644 "${FILES}/mesh.txt" "${ROOTFS_DIR}/boot/firmware/mesh.txt"

install -d "${ROOTFS_DIR}/opt/ardudeck-agent"
tar -xzf "${BASE_DIR}/ardudeck-agent.tgz" -C "${ROOTFS_DIR}/opt/ardudeck-agent" --strip-components=1

# TELEM2 on GPIO14/15: the PL011 UART without Bluetooth, no serial console on it.
CONFIG="${ROOTFS_DIR}/boot/firmware/config.txt"
grep -q '^enable_uart=1' "${CONFIG}" || echo 'enable_uart=1' >> "${CONFIG}"
grep -q '^dtoverlay=disable-bt' "${CONFIG}" || echo 'dtoverlay=disable-bt' >> "${CONFIG}"
sed -i 's/console=serial0,[0-9]* //' "${ROOTFS_DIR}/boot/firmware/cmdline.txt"

on_chroot <<CHROOT
systemctl disable serial-getty@ttyAMA0.service hciuart.service 2>/dev/null || true
systemctl enable ardudeck-mesh.service ardudeck-mesh-reload.path babeld.service wg-quick@wg0.service mavlink-router.service ardudeck-agent.service
usermod -aG dialout ${FIRST_USER_NAME}
CHROOT
