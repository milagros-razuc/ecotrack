#ifndef ECOTRACK_SHADOW_INTERVAL_H
#define ECOTRACK_SHADOW_INTERVAL_H

#include <cctype>
#include <string>

struct ShadowDesired {
  bool jsonValid = false;
  bool keyValid = false;
  bool valueInteger = false;
  bool versionInteger = false;
  int value = 0;
  int version = 0;
};

enum class ShadowDecision {
  Ignore,
  IgnoreOld,
  RepeatApplied,
  Apply,
  RejectValue,
  RejectVersion,
};

inline bool parsePositiveClientId(const std::string& value, int& clientId) {
  if (value.empty()) return false;
  unsigned long parsed = 0;
  for (char c : value) {
    if (c < '0' || c > '9') return false;
    parsed = parsed * 10UL + static_cast<unsigned long>(c - '0');
    if (parsed > 2147483647UL) return false;
  }
  if (parsed == 0) return false;
  clientId = static_cast<int>(parsed);
  return true;
}

inline bool parseShadowDesiredTopic(const std::string& topic,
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
  if (count != 5) return false;

  int ignoredClientId = 0;
  if (parts[0] != "ecotrack" || parts[2] != ownDeviceId ||
      parts[3] != "shadow" || parts[4] != "desired" ||
      !parsePositiveClientId(parts[1], ignoredClientId)) {
    return false;
  }
  clientId = parts[1];
  return true;
}

inline bool isMeasurementIntervalValid(int value) {
  return value >= 10 && value <= 3600;
}

inline bool parseJsonStringField(const std::string& json,
                                 const char* field,
                                 std::string& value) {
  const std::string marker = std::string("\"") + field + "\"";
  size_t pos = json.find(marker);
  if (pos == std::string::npos) return false;
  pos = json.find(':', pos + marker.size());
  if (pos == std::string::npos) return false;
  ++pos;
  while (pos < json.size() &&
         std::isspace(static_cast<unsigned char>(json[pos]))) ++pos;
  if (pos >= json.size() || json[pos] != '"') return false;
  const size_t begin = ++pos;
  const size_t end = json.find('"', begin);
  if (end == std::string::npos) return false;
  value = json.substr(begin, end - begin);
  return true;
}

inline bool parseJsonIntegerField(const std::string& json,
                                  const char* field,
                                  int& value) {
  const std::string marker = std::string("\"") + field + "\"";
  size_t pos = json.find(marker);
  if (pos == std::string::npos) return false;
  pos = json.find(':', pos + marker.size());
  if (pos == std::string::npos) return false;
  ++pos;
  while (pos < json.size() &&
         std::isspace(static_cast<unsigned char>(json[pos]))) ++pos;
  if (pos >= json.size()) return false;

  bool negative = false;
  if (json[pos] == '-') {
    negative = true;
    ++pos;
  }
  if (pos >= json.size() || json[pos] < '0' || json[pos] > '9') return false;

  long parsed = 0;
  const size_t digitsStart = pos;
  while (pos < json.size() && json[pos] >= '0' && json[pos] <= '9') {
    parsed = parsed * 10L + (json[pos] - '0');
    if (parsed > 2147483647L) return false;
    ++pos;
  }
  if (pos == digitsStart) return false;
  while (pos < json.size() &&
         std::isspace(static_cast<unsigned char>(json[pos]))) ++pos;
  if (pos < json.size() && json[pos] != ',' && json[pos] != '}') return false;
  value = negative ? -static_cast<int>(parsed) : static_cast<int>(parsed);
  return true;
}

inline bool parseDesiredJson(const std::string& json, ShadowDesired& parsed) {
  parsed = ShadowDesired{};
  if (json.empty()) return false;

  size_t begin = 0;
  while (begin < json.size() &&
         std::isspace(static_cast<unsigned char>(json[begin]))) ++begin;
  size_t end = json.size();
  while (end > begin &&
         std::isspace(static_cast<unsigned char>(json[end - 1]))) --end;
  if (begin >= end || json[begin] != '{' || json[end - 1] != '}') return false;

  parsed.jsonValid = true;
  std::string key;
  parsed.keyValid = parseJsonStringField(json, "key", key) &&
                    key == "measurement_interval";
  parsed.valueInteger = parseJsonIntegerField(json, "value", parsed.value);
  parsed.versionInteger = parseJsonIntegerField(json, "version", parsed.version);
  return parsed.jsonValid;
}

inline ShadowDecision decideShadowDesired(int value,
                                          int version,
                                          int latestAppliedVersion,
                                          int appliedValue,
                                          int latestRejectedVersion) {
  if (version <= 0) return ShadowDecision::RejectVersion;

  const int latestVersion =
      latestAppliedVersion > latestRejectedVersion
          ? latestAppliedVersion
          : latestRejectedVersion;
  if (version < latestVersion) return ShadowDecision::IgnoreOld;
  if (version == latestAppliedVersion &&
      version == latestVersion &&
      value == appliedValue &&
      isMeasurementIntervalValid(appliedValue)) {
    return ShadowDecision::RepeatApplied;
  }
  if (version == latestAppliedVersion ||
      version == latestRejectedVersion) {
    return ShadowDecision::Ignore;
  }
  if (!isMeasurementIntervalValid(value)) return ShadowDecision::RejectValue;
  return ShadowDecision::Apply;
}

#endif
