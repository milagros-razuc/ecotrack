#ifndef ECOTRACK_OTA_DECISION_H
#define ECOTRACK_OTA_DECISION_H

#include <cctype>
#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

#include "FirmwareRecoveryPolicy.h"
#include "ShadowInterval.h"

constexpr uint32_t OTA_MAX_IMAGE_BYTES = 1966080U;
constexpr size_t OTA_MIN_FREE_HEAP = 40U * 1024U;
constexpr uint32_t OTA_VERIFY_TIMEOUT_MS = 5U * 60U * 1000U;

enum class OtaResult {
  None,
  Downloading,
  Applied,
  Rejected,
  Failed,
};

enum class OtaReason {
  VersionInvalid,
  FirmwareInvalid,
  HashInvalid,
  SizeInvalid,
  ClaimFailed,
  DownloadFailed,
  HashMismatch,
  WriteFailed,
  InsufficientMemory,
  InsufficientSpace,
  UnhealthyAfterBoot,
};

enum class OtaDecision {
  Ignore,
  Reject,
  RepeatApplied,
  Applied,
  Download,
};

enum class OtaBootDecision {
  NoAction,
  CheckHealth,
  RollbackFailed,
  Applied,
  CheckHealthAndMarkValidWithoutReport,
};

struct OtaReasonDefinition {
  OtaReason reason;
  const char* text;
  OtaResult result;
};

inline const OtaReasonDefinition* otaReasonDefinitions(size_t& count) {
  static const OtaReasonDefinition definitions[] = {
      {OtaReason::VersionInvalid, "version_invalida", OtaResult::Rejected},
      {OtaReason::FirmwareInvalid, "firmware_invalido", OtaResult::Rejected},
      {OtaReason::HashInvalid, "hash_invalido", OtaResult::Rejected},
      {OtaReason::SizeInvalid, "tamano_invalido", OtaResult::Rejected},
      {OtaReason::ClaimFailed, "claim_fallido", OtaResult::Failed},
      {OtaReason::DownloadFailed, "descarga_fallida", OtaResult::Failed},
      {OtaReason::HashMismatch, "hash_no_coincide", OtaResult::Failed},
      {OtaReason::WriteFailed, "escritura_fallida", OtaResult::Failed},
      {OtaReason::InsufficientMemory, "memoria_insuficiente", OtaResult::Failed},
      {OtaReason::InsufficientSpace, "espacio_insuficiente", OtaResult::Failed},
      {OtaReason::UnhealthyAfterBoot, "no_arranco_sano", OtaResult::Failed},
  };
  count = sizeof(definitions) / sizeof(definitions[0]);
  return definitions;
}

inline const OtaReasonDefinition* otaReasonDefinition(OtaReason reason) {
  size_t count = 0;
  const OtaReasonDefinition* definitions = otaReasonDefinitions(count);
  for (size_t i = 0; i < count; ++i) {
    if (definitions[i].reason == reason) return &definitions[i];
  }
  return nullptr;
}

inline const char* otaReasonToString(OtaReason reason) {
  const OtaReasonDefinition* definition = otaReasonDefinition(reason);
  return definition == nullptr ? "" : definition->text;
}

inline OtaResult otaResultForReason(OtaReason reason) {
  const OtaReasonDefinition* definition = otaReasonDefinition(reason);
  return definition == nullptr ? OtaResult::None : definition->result;
}

inline const char* otaResultToString(OtaResult result) {
  switch (result) {
    case OtaResult::Downloading: return "downloading";
    case OtaResult::Applied: return "applied";
    case OtaResult::Rejected: return "rejected";
    case OtaResult::Failed: return "failed";
    case OtaResult::None: return "";
  }
  return "";
}

inline bool parseOtaDesiredTopic(const std::string& topic,
                                 const std::string& ownDeviceId,
                                 std::string& clientId) {
  if (topic.empty()) return false;
  std::string parts[5];
  size_t start = 0;
  size_t count = 0;
  for (size_t i = 0; i <= topic.length(); ++i) {
    if (i == topic.length() || topic[i] == '/') {
      if (i == start || count >= 5) return false;
      parts[count++] = topic.substr(start, i - start);
      start = i + 1;
    }
  }
  int parsedClientId = 0;
  if (count != 5 || parts[0] != "ecotrack" ||
      parts[2] != ownDeviceId || parts[3] != "ota" ||
      parts[4] != "desired" ||
      !parsePositiveClientId(parts[1], parsedClientId)) {
    return false;
  }
  clientId = parts[1];
  return true;
}

namespace ota_detail {

enum class JsonValueKind {
  String,
  Number,
  Other,
};

struct JsonField {
  std::string key;
  std::string rawValue;
  JsonValueKind kind;
};

class JsonObjectParser {
 public:
  explicit JsonObjectParser(const std::string& input) : input_(input) {}

  bool parse(std::vector<JsonField>& fields) {
    skipWhitespace();
    if (!consume('{')) return false;
    skipWhitespace();
    if (consume('}')) {
      skipWhitespace();
      return position_ == input_.size();
    }
    while (position_ < input_.size()) {
      std::string key;
      if (!parseString(key)) return false;
      skipWhitespace();
      if (!consume(':')) return false;
      skipWhitespace();
      const size_t valueStart = position_;
      JsonValueKind kind = JsonValueKind::Other;
      if (!parseValue(0, kind)) return false;
      const std::string rawValue = input_.substr(valueStart, position_ - valueStart);
      for (const JsonField& field : fields) {
        if (field.key == key) return false;
      }
      fields.push_back({key, rawValue, kind});
      skipWhitespace();
      if (consume('}')) {
        skipWhitespace();
        return position_ == input_.size();
      }
      if (!consume(',')) return false;
      skipWhitespace();
    }
    return false;
  }

 private:
  bool parseString(std::string& decoded) {
    if (!consume('"')) return false;
    decoded.clear();
    while (position_ < input_.size()) {
      const unsigned char current = static_cast<unsigned char>(input_[position_++]);
      if (current == '"') return true;
      if (current < 0x20) return false;
      if (current != '\\') {
        decoded.push_back(static_cast<char>(current));
        continue;
      }
      if (position_ >= input_.size()) return false;
      const char escaped = input_[position_++];
      switch (escaped) {
        case '"': decoded.push_back('"'); break;
        case '\\': decoded.push_back('\\'); break;
        case '/': decoded.push_back('/'); break;
        case 'b': decoded.push_back('\b'); break;
        case 'f': decoded.push_back('\f'); break;
        case 'n': decoded.push_back('\n'); break;
        case 'r': decoded.push_back('\r'); break;
        case 't': decoded.push_back('\t'); break;
        case 'u': {
          if (position_ + 4 > input_.size()) return false;
          unsigned int codePoint = 0;
          for (int i = 0; i < 4; ++i) {
            const char digit = input_[position_++];
            codePoint <<= 4;
            if (digit >= '0' && digit <= '9') codePoint += digit - '0';
            else if (digit >= 'a' && digit <= 'f') codePoint += digit - 'a' + 10;
            else if (digit >= 'A' && digit <= 'F') codePoint += digit - 'A' + 10;
            else return false;
          }
          if (codePoint <= 0x7f) decoded.push_back(static_cast<char>(codePoint));
          else decoded.push_back('?');
          break;
        }
        default: return false;
      }
    }
    return false;
  }

  bool parseValue(unsigned int depth, JsonValueKind& kind) {
    if (depth > 32 || position_ >= input_.size()) return false;
    if (input_[position_] == '"') {
      std::string ignored;
      kind = JsonValueKind::String;
      return parseString(ignored);
    }
    if (input_[position_] == '{') return parseObject(depth + 1);
    if (input_[position_] == '[') return parseArray(depth + 1);
    if (input_[position_] == '-' ||
        (input_[position_] >= '0' && input_[position_] <= '9')) {
      kind = JsonValueKind::Number;
      return parseNumber();
    }
    if (consumeLiteral("true") || consumeLiteral("false") ||
        consumeLiteral("null")) {
      kind = JsonValueKind::Other;
      return true;
    }
    return false;
  }

  bool parseObject(unsigned int depth) {
    if (!consume('{')) return false;
    skipWhitespace();
    if (consume('}')) return true;
    while (position_ < input_.size()) {
      std::string ignored;
      if (!parseString(ignored)) return false;
      skipWhitespace();
      if (!consume(':')) return false;
      skipWhitespace();
      JsonValueKind nestedKind = JsonValueKind::Other;
      if (!parseValue(depth, nestedKind)) return false;
      skipWhitespace();
      if (consume('}')) return true;
      if (!consume(',')) return false;
      skipWhitespace();
    }
    return false;
  }

  bool parseArray(unsigned int depth) {
    if (!consume('[')) return false;
    skipWhitespace();
    if (consume(']')) return true;
    while (position_ < input_.size()) {
      JsonValueKind nestedKind = JsonValueKind::Other;
      if (!parseValue(depth, nestedKind)) return false;
      skipWhitespace();
      if (consume(']')) return true;
      if (!consume(',')) return false;
      skipWhitespace();
    }
    return false;
  }

  bool parseNumber() {
    consume('-');
    if (position_ >= input_.size()) return false;
    if (input_[position_] == '0') {
      ++position_;
      if (position_ < input_.size() &&
          input_[position_] >= '0' && input_[position_] <= '9') {
        return false;
      }
    } else {
      if (input_[position_] < '1' || input_[position_] > '9') return false;
      while (position_ < input_.size() &&
             input_[position_] >= '0' && input_[position_] <= '9') {
        ++position_;
      }
    }
    if (consume('.')) {
      if (position_ >= input_.size() ||
          input_[position_] < '0' || input_[position_] > '9') return false;
      while (position_ < input_.size() &&
             input_[position_] >= '0' && input_[position_] <= '9') {
        ++position_;
      }
    }
    if (position_ < input_.size() &&
        (input_[position_] == 'e' || input_[position_] == 'E')) {
      ++position_;
      if (position_ < input_.size() &&
          (input_[position_] == '+' || input_[position_] == '-')) {
        ++position_;
      }
      if (position_ >= input_.size() ||
          input_[position_] < '0' || input_[position_] > '9') return false;
      while (position_ < input_.size() &&
             input_[position_] >= '0' && input_[position_] <= '9') {
        ++position_;
      }
    }
    return true;
  }

  bool consumeLiteral(const char* literal) {
    size_t i = 0;
    while (literal[i] != '\0') {
      if (position_ + i >= input_.size() || input_[position_ + i] != literal[i]) {
        return false;
      }
      ++i;
    }
    position_ += i;
    return true;
  }

  bool consume(char expected) {
    if (position_ >= input_.size() || input_[position_] != expected) return false;
    ++position_;
    return true;
  }

  void skipWhitespace() {
    while (position_ < input_.size() &&
           std::isspace(static_cast<unsigned char>(input_[position_]))) {
      ++position_;
    }
  }

  const std::string& input_;
  size_t position_ = 0;
};

inline const JsonField* findField(const std::vector<JsonField>& fields,
                                  const char* key) {
  for (const JsonField& field : fields) {
    if (field.key == key) return &field;
  }
  return nullptr;
}

inline std::string fieldJson(const JsonField* field) {
  return field == nullptr ? std::string()
                          : std::string("{\"field\":") + field->rawValue + "}";
}

inline bool parseInteger(const JsonField* field, int& value) {
  return field != nullptr && field->kind == JsonValueKind::Number &&
      parseJsonIntegerField(fieldJson(field), "field", value);
}

inline bool parseString(const JsonField* field, std::string& value) {
  return field != nullptr && field->kind == JsonValueKind::String &&
      parseJsonStringField(fieldJson(field), "field", value);
}

inline bool parsePositiveIntegerAboveIntMax(const JsonField* field,
                                            uint64_t& value) {
  if (field == nullptr || field->kind != JsonValueKind::Number ||
      field->rawValue.empty()) return false;
  uint64_t parsed = 0;
  for (char digit : field->rawValue) {
    if (digit < '0' || digit > '9') return false;
    const uint64_t numeric = static_cast<uint64_t>(digit - '0');
    if (parsed > (UINT64_MAX - numeric) / 10U) return false;
    parsed = parsed * 10U + numeric;
  }
  if (parsed <= 2147483647ULL) return false;
  value = parsed;
  return true;
}

inline std::string escapeJsonString(const std::string& value) {
  static const char hex[] = "0123456789abcdef";
  std::string escaped;
  for (unsigned char character : value) {
    switch (character) {
      case '"': escaped += "\\\""; break;
      case '\\': escaped += "\\\\"; break;
      case '\b': escaped += "\\b"; break;
      case '\f': escaped += "\\f"; break;
      case '\n': escaped += "\\n"; break;
      case '\r': escaped += "\\r"; break;
      case '\t': escaped += "\\t"; break;
      default:
        if (character < 0x20) {
          escaped += "\\u00";
          escaped.push_back(hex[(character >> 4) & 0x0f]);
          escaped.push_back(hex[character & 0x0f]);
        } else {
          escaped.push_back(static_cast<char>(character));
        }
    }
  }
  return escaped;
}

inline std::string buildReportedPayload(uint64_t version,
                                        const std::string& firmware,
                                        const std::string& running,
                                        OtaResult result,
                                        const OtaReason* reason) {
  const char* resultText = otaResultToString(result);
  if (resultText[0] == '\0') return "";
  if (reason != nullptr) {
    if (otaResultForReason(*reason) != result) return "";
  } else if (result != OtaResult::Downloading && result != OtaResult::Applied) {
    return "";
  }

  std::string payload = "{\"version\":" + std::to_string(version)
      + ",\"firmware\":\"" + escapeJsonString(firmware)
      + "\",\"running\":\"" + escapeJsonString(running)
      + "\",\"result\":\"" + resultText + "\"";
  if (reason != nullptr) {
    const char* reasonText = otaReasonToString(*reason);
    if (reasonText[0] == '\0') return "";
    payload += ",\"reason\":\"";
    payload += reasonText;
    payload += '"';
  }
  payload += '}';
  return payload;
}

}  // namespace ota_detail

struct OtaDesiredDecision {
  OtaDecision decision = OtaDecision::Ignore;
  uint64_t version = 0;
  std::string firmware;
  std::string sha256;
  uint32_t size = 0;
  OtaReason reason = OtaReason::VersionInvalid;
  bool hasReason = false;
};

inline OtaDesiredDecision decideOtaDesired(const std::string& payload,
                                           uint64_t lastHandledVersion,
                                           const std::string& runningFirmware) {
  OtaDesiredDecision result;
  if (payload.empty()) return result;

  std::vector<ota_detail::JsonField> fields;
  ota_detail::JsonObjectParser parser(payload);
  if (!parser.parse(fields)) return result;

  const ota_detail::JsonField* typeField = ota_detail::findField(fields, "type");
  std::string type;
  if (!ota_detail::parseString(typeField, type) || type != "firmware_update") {
    return result;
  }

  const ota_detail::JsonField* versionField =
      ota_detail::findField(fields, "version");
  int parsedVersion = 0;
  if (!ota_detail::parseInteger(versionField, parsedVersion)) {
    uint64_t oversizedVersion = 0;
    if (ota_detail::parsePositiveIntegerAboveIntMax(versionField, oversizedVersion)) {
      result.decision = OtaDecision::Reject;
      result.version = oversizedVersion;
      result.reason = OtaReason::VersionInvalid;
      result.hasReason = true;
    }
    return result;
  }
  if (parsedVersion < 1) return result;
  result.version = static_cast<uint64_t>(parsedVersion);

  std::string firmware;
  if (!ota_detail::parseString(
          ota_detail::findField(fields, "firmware"), firmware) ||
      !isValidFirmwareVersion(firmware)) {
    result.decision = OtaDecision::Reject;
    result.reason = OtaReason::FirmwareInvalid;
    result.hasReason = true;
    return result;
  }

  std::string sha256;
  if (!ota_detail::parseString(
          ota_detail::findField(fields, "sha256"), sha256) ||
      sha256.size() != 64) {
    result.decision = OtaDecision::Reject;
    result.reason = OtaReason::HashInvalid;
    result.hasReason = true;
    return result;
  }
  for (char digit : sha256) {
    if (!((digit >= '0' && digit <= '9') || (digit >= 'a' && digit <= 'f'))) {
      result.decision = OtaDecision::Reject;
      result.reason = OtaReason::HashInvalid;
      result.hasReason = true;
      return result;
    }
  }

  int parsedSize = 0;
  if (!ota_detail::parseInteger(
          ota_detail::findField(fields, "size"), parsedSize) ||
      parsedSize < 1 ||
      static_cast<uint32_t>(parsedSize) > OTA_MAX_IMAGE_BYTES) {
    result.decision = OtaDecision::Reject;
    result.reason = OtaReason::SizeInvalid;
    result.hasReason = true;
    return result;
  }

  result.firmware = firmware;
  result.sha256 = sha256;
  result.size = static_cast<uint32_t>(parsedSize);
  if (result.version < lastHandledVersion) return result;
  if (result.version == lastHandledVersion) {
    if (firmware == runningFirmware) {
      result.decision = OtaDecision::RepeatApplied;
    }
    return result;
  }
  if (firmware == runningFirmware) {
    result.decision = OtaDecision::Applied;
    return result;
  }
  result.decision = OtaDecision::Download;
  return result;
}

inline OtaBootDecision decideOtaBoot(bool imagePendingVerification,
                                     const std::string& runningFirmware,
                                     const std::string& pendingFirmware) {
  // Si el bootloader aún verifica la imagen esperada, correr los chequeos de salud.
  if (imagePendingVerification && !pendingFirmware.empty() &&
      runningFirmware == pendingFirmware) {
    return OtaBootDecision::CheckHealth;
  }
  // Sin imagen pendiente, arrancar en otra versión indica rollback.
  if (!imagePendingVerification && !pendingFirmware.empty() &&
      runningFirmware != pendingFirmware) {
    return OtaBootDecision::RollbackFailed;
  }
  // La imagen pendiente ya quedó válida; reportar aplicada y limpiar el pendiente.
  if (!imagePendingVerification && !pendingFirmware.empty() &&
      runningFirmware == pendingFirmware) {
    return OtaBootDecision::Applied;
  }
  // Sin pendingFirmware no hay versión que reportar, pero sí se valida la imagen.
  if (imagePendingVerification && pendingFirmware.empty()) {
    return OtaBootDecision::CheckHealthAndMarkValidWithoutReport;
  }
  return OtaBootDecision::NoAction;
}

inline bool isOtaHealthy(bool wifiConnected,
                         bool enrollmentOk,
                         bool mqttConnected,
                         bool reportPublished) {
  return wifiConnected && enrollmentOk && mqttConnected && reportPublished;
}

inline bool isOtaVerificationExpired(uint32_t startedAt, uint32_t now) {
  return static_cast<uint32_t>(now - startedAt) >= OTA_VERIFY_TIMEOUT_MS;
}

inline bool contentLengthMatches(int64_t contentLength, uint32_t size) {
  return contentLength >= 0 &&
      static_cast<uint64_t>(contentLength) == static_cast<uint64_t>(size);
}

inline std::string buildOtaReportedPayload(uint64_t version,
                                           const std::string& firmware,
                                           const std::string& running,
                                           OtaResult result) {
  return ota_detail::buildReportedPayload(
      version, firmware, running, result, nullptr);
}

inline std::string buildOtaReportedPayload(uint64_t version,
                                           const std::string& firmware,
                                           const std::string& running,
                                           OtaReason reason) {
  const OtaResult result = otaResultForReason(reason);
  if (result == OtaResult::None) return "";
  return ota_detail::buildReportedPayload(
      version, firmware, running, result, &reason);
}

#endif
