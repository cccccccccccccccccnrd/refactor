# U-Boot for the Radxa ROCK 2F (RK3528), mainline. The RK3528 has no mainline TF-A yet, so the BL31 and the
# DDR init (TPL) are Rockchip's blobs from rkbin, as Armbian does for this board.
# The result, u-boot-rockchip.bin, goes onto the card at 32 KiB (see rock-2f.nix).
{ lib, buildUBoot, fetchurl }:

let
  rkbin = "3e288fe814e059dd06833495f845cab04ac20a5c";
  blob = name: hash: fetchurl {
    url = "https://raw.githubusercontent.com/rockchip-linux/rkbin/${rkbin}/bin/rk35/${name}";
    inherit hash;
  };
in
(buildUBoot {
  version = "2026.10";
  src = fetchurl {
    url = "https://github.com/u-boot/u-boot/archive/refs/tags/v2026.10.tar.gz";
    hash = "sha256-+UOog4nI/XCmsNBhqIJnRl4UPHym6it1g3qyD1tgxzk=";
  };
  # covers the ROCK 2A and 2F (and picks the 2F's device tree from the board's EEPROM)
  defconfig = "rock-2-rk3528_defconfig";
  extraMeta.platforms = [ "aarch64-linux" ];
  # as make variables: binman reads them from there (as plain attributes they don't reach the build)
  extraMakeFlags = [
    "BL31=${blob "rk3528_bl31_v1.21.elf" "sha256-qwsw1Z6BuKFOxvRTFtHdm+/CP64CNyqYnsY8kKR5C6s="}"
    "ROCKCHIP_TPL=${blob "rk3528_ddr_1056MHz_v1.14.bin" "sha256-pKbYZveJ0MBjM05IY6x7TtEbzcc16kj+PAIAV1WS7fg="}"
  ];
  filesToInstall = [ "u-boot-rockchip.bin" ];
}).overrideAttrs (_: {
  # nixpkgs' own U-Boot patches are for its pinned version (and Raspberry Pis): not for this tag
  patches = [ ];
})
