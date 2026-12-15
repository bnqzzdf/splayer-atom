#ifndef SPLAYER_DIRETTA_WIRE_REV_HPP
#define SPLAYER_DIRETTA_WIRE_REV_HPP

#include <cstddef>
#include <cstdint>

namespace atom_diretta {

inline constexpr bool wire_is_sync_rev1(std::uint16_t id) noexcept {
  return (id >= 0x04 && id <= 0x0a) || (id >= 0x0e && id <= 0x0f) ||
         (id >= 0x12 && id <= 0x15) || (id >= 0x18 && id <= 0x1f) ||
         (id >= 0x46 && id <= 0x4b);
}

inline constexpr bool wire_is_feedback_rev1(std::uint16_t id) noexcept {
  return (id >= 0x0b && id <= 0x0d) || (id >= 0x4c && id <= 0x4d);
}

inline constexpr std::uint16_t wire_to_peer(std::uint16_t rev1_id) noexcept {
  if (rev1_id == 0x7f00) return 0x1f00;
  if (rev1_id == 0x7f01) return 0x1f01;
  if (rev1_id == 0x7f02) return 0x2f02;
  if (rev1_id >= 0x100) return rev1_id;
  if (wire_is_sync_rev1(rev1_id)) {
    return static_cast<std::uint16_t>(rev1_id + 0x1000);
  }
  if (wire_is_feedback_rev1(rev1_id)) {
    return static_cast<std::uint16_t>(rev1_id + 0x2000);
  }
  return rev1_id;
}

inline constexpr std::uint16_t wire_from_peer(std::uint16_t rev2_id) noexcept {
  if (rev2_id == 0x1f00) return 0x7f00;
  if (rev2_id == 0x1f01) return 0x7f01;
  if (rev2_id == 0x2f02) return 0x7f02;
  if (rev2_id >= 0x1000 && rev2_id < 0x2000) {
    return static_cast<std::uint16_t>(rev2_id - 0x1000);
  }
  if (rev2_id >= 0x2000 && rev2_id < 0x3000) {
    return static_cast<std::uint16_t>(rev2_id - 0x2000);
  }
  return rev2_id;
}

inline bool wire_rewrite_control_header(std::uint8_t* data, std::size_t len,
                                        bool outgoing) noexcept {
  if (data == nullptr || len < 16 || data[0] != 0x64 || data[1] != 0x00) {
    return false;
  }
  const std::uint16_t id =
      static_cast<std::uint16_t>(data[4] | (data[5] << 8));
  const std::uint16_t mapped =
      outgoing ? wire_to_peer(id) : (id < 0x100 ? id : wire_from_peer(id));
  if (mapped != id) {
    data[4] = static_cast<std::uint8_t>(mapped & 0xff);
    data[5] = static_cast<std::uint8_t>((mapped >> 8) & 0xff);
  }
  return true;
}

}  // namespace atom_diretta

#endif
