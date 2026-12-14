# The hardware: a Radxa ROCK 2F (Rockchip RK3528, 4 × Cortex-A53) booting from its microSD card.
# Mainline everything: the kernel has the board (rk3528-rock-2f.dts, checked in Linux 7.3), and so does U-Boot
# (rock-2-rk3528_defconfig, checked in v2026.10).
{ config, lib, pkgs, modulesPath, ... }:

let
  uboot = pkgs.callPackage ./u-boot.nix { };
in
{
  imports = [ "${modulesPath}/installer/sd-card/sd-image.nix" ];

  boot.kernelPackages = pkgs.linuxPackages_latest;
  # the debug UART (3-pin header, 1500000 baud) and the HDMI screen
  boot.kernelParams = [ "console=ttyS0,1500000" "console=tty1" ];
  boot.initrd.availableKernelModules = [ "dw_mmc_rockchip" "sdhci_of_dwcmshc" "mmc_block" "usb_storage" "uas" ];

  boot.loader.grub.enable = false;
  boot.loader.generic-extlinux-compatible.enable = true;

  hardware.deviceTree = {
    enable = true;
    name = "rockchip/rk3528-rock-2f.dtb"; # extlinux names it, so U-Boot's own guess doesn't matter
    filter = "rk3528-rock-2f.dtb";
    # the four push buttons on the 40-pin header, each between a GPIO and GND (internal pull-ups):
    # a gpio-keys input device, so the editor reads them like a keyboard (server/button.js).
    #   print  pin 40  GPIO1_C0  KEY_PRINT (210)   GND pin 39, right beside it
    #   b2     pin 38  GPIO1_B7  KEY_F13 (183)     GND pin 34
    #   b3     pin 36  GPIO1_B4  KEY_F14 (184)     GND pin 30
    #   b4     pin 35  GPIO1_B6  KEY_F15 (185)     GND pin 25
    overlays = [{
      name = "refactor-buttons";
      dtsText = ''
        /dts-v1/;
        /plugin/;

        #include <dt-bindings/gpio/gpio.h>
        #include <dt-bindings/input/input.h>
        #include <dt-bindings/pinctrl/rockchip.h>

        / {
          compatible = "radxa,rock-2f";

          fragment@0 {
            target = <&pinctrl>;
            __overlay__ {
              refactor-buttons {
                refactor_buttons_pins: refactor-buttons-pins {
                  rockchip,pins =
                    <1 RK_PC0 RK_FUNC_GPIO &pcfg_pull_up>,
                    <1 RK_PB7 RK_FUNC_GPIO &pcfg_pull_up>,
                    <1 RK_PB4 RK_FUNC_GPIO &pcfg_pull_up>,
                    <1 RK_PB6 RK_FUNC_GPIO &pcfg_pull_up>;
                };
              };
            };
          };

          fragment@1 {
            target-path = "/";
            __overlay__ {
              refactor-buttons {
                compatible = "gpio-keys";
                pinctrl-names = "default";
                pinctrl-0 = <&refactor_buttons_pins>;

                print {
                  label = "print";
                  linux,code = <KEY_PRINT>;
                  gpios = <&gpio1 RK_PC0 GPIO_ACTIVE_LOW>;
                  debounce-interval = <50>;
                };
                b2 {
                  label = "b2";
                  linux,code = <KEY_F13>;
                  gpios = <&gpio1 RK_PB7 GPIO_ACTIVE_LOW>;
                  debounce-interval = <50>;
                };
                b3 {
                  label = "b3";
                  linux,code = <KEY_F14>;
                  gpios = <&gpio1 RK_PB4 GPIO_ACTIVE_LOW>;
                  debounce-interval = <50>;
                };
                b4 {
                  label = "b4";
                  linux,code = <KEY_F15>;
                  gpios = <&gpio1 RK_PB6 GPIO_ACTIVE_LOW>;
                  debounce-interval = <50>;
                };
              };
            };
          };
        };
      '';
    }];
  };

  # the SD card image: U-Boot in the gap before the first partition (Rockchip's boot ROM looks at sector 64),
  # the kernels and extlinux.conf in /boot on the root partition
  image.baseName = "refactor-rock-2f";
  sdImage = {
    compressImage = false;
    firmwareSize = 16; # an unused FAT partition the image module always makes
    # U-Boot's second stage (u-boot.itb) sits at 8 MiB and the whole of it reaches ~9.6 MiB: partitions after
    firmwarePartitionOffset = 16;
    populateFirmwareCommands = "";
    populateRootCommands = ''
      mkdir -p ./files/boot
      ${config.boot.loader.generic-extlinux-compatible.populateCmd} -c ${config.system.build.toplevel} -d ./files/boot
    '';
    postBuildCommands = ''
      dd if=${uboot}/u-boot-rockchip.bin of=$img bs=32k seek=1 conv=notrunc
    '';
  };
  # (on first boot the image module grows the root partition to fill the card)
}
