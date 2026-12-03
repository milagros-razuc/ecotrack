#include <cstdint>
#include <exception>
#include <iostream>
#include <stdexcept>
#include <string>

#include "../OtaDecision.h"

namespace {
int passed = 0;
int failed = 0;

template <typename Test>
void runTest(const char* name, Test test) {
  try {
    test();
    ++passed;
    std::cout << "PASS: " << name << '\n';
  } catch (const std::exception& error) {
    ++failed;
    std::cerr << "FAIL: " << name << ": " << error.what() << '\n';
  }
}

#define REQUIRE(condition) \
  do { \
    if (!(condition)) throw std::runtime_error(#condition); \
  } while (false)

std::string desiredJson(const std::string& version = "2",
                       const std::string& firmware = "1.2.0",
                       const std::string& sha256 = std::string(64, 'a'),
                       const std::string& size = "100",
                       const std::string& type = "\"firmware_update\"") {
  return "{\"type\":" + type + ",\"version\":" + version
      + ",\"firmware\":\"" + firmware + "\",\"sha256\":\""
      + sha256 + "\",\"size\":" + size
      + ",\"updatedAt\":\"2026-12-03T10:00:00Z\"}";
}

void requireReason(const OtaDesiredDecision& decision, OtaReason expected) {
  REQUIRE(decision.decision == OtaDecision::Reject);
  REQUIRE(decision.hasReason);
  REQUIRE(decision.reason == expected);
}

struct ExpectedReason {
  OtaReason reason;
  const char* text;
  OtaResult result;
};

const ExpectedReason kContractReasons[] = {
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
}  // namespace

int main() {
  runTest("acepta el topic desired propio y extrae cliente_id", [] {
    std::string clientId;
    REQUIRE(parseOtaDesiredTopic(
        "ecotrack/42/DEVICE-A/ota/desired", "DEVICE-A", clientId));
    REQUIRE(clientId == "42");
  });
  runTest("ignora el topic de otro dispositivo", [] {
    std::string clientId;
    REQUIRE(!parseOtaDesiredTopic(
        "ecotrack/42/DEVICE-B/ota/desired", "DEVICE-A", clientId));
  });
  runTest("ignora el topic con prefijo distinto", [] {
    std::string clientId;
    REQUIRE(!parseOtaDesiredTopic(
        "other/42/DEVICE-A/ota/desired", "DEVICE-A", clientId));
  });
  runTest("ignora el topic con cliente_id cero", [] {
    std::string clientId;
    REQUIRE(!parseOtaDesiredTopic(
        "ecotrack/0/DEVICE-A/ota/desired", "DEVICE-A", clientId));
  });
  runTest("ignora el topic con segmentos adicionales", [] {
    std::string clientId;
    REQUIRE(!parseOtaDesiredTopic(
        "ecotrack/42/DEVICE-A/ota/desired/extra", "DEVICE-A", clientId));
  });
  runTest("payload retained vacío se ignora sin reporte", [] {
    const OtaDesiredDecision result = decideOtaDesired("", 0, "1.1.0");
    REQUIRE(result.decision == OtaDecision::Ignore);
    REQUIRE(!result.hasReason);
  });
  runTest("JSON malformado se ignora sin reporte", [] {
    const OtaDesiredDecision result = decideOtaDesired(
        "{\"type\":\"firmware_update\"", 0, "1.1.0");
    REQUIRE(result.decision == OtaDecision::Ignore);
    REQUIRE(!result.hasReason);
  });
  runTest("tipo distinto se ignora sin reporte", [] {
    const OtaDesiredDecision result = decideOtaDesired(
        desiredJson("2", "1.2.0", std::string(64, 'a'), "100", "\"shadow\""),
        0, "1.1.0");
    REQUIRE(result.decision == OtaDecision::Ignore);
  });
  runTest("version JSON de tipo string se ignora sin reporte", [] {
    const OtaDesiredDecision result = decideOtaDesired(
        desiredJson("\"2\""), 0, "1.1.0");
    REQUIRE(result.decision == OtaDecision::Ignore);
  });
  runTest("version fraccionaria se ignora sin reporte", [] {
    const OtaDesiredDecision result = decideOtaDesired(
        desiredJson("2.5"), 0, "1.1.0");
    REQUIRE(result.decision == OtaDecision::Ignore);
  });
  runTest("version cero se ignora sin reporte", [] {
    const OtaDesiredDecision result = decideOtaDesired(
        desiredJson("0"), 0, "1.1.0");
    REQUIRE(result.decision == OtaDecision::Ignore);
  });
  runTest("version negativa se ignora sin reporte", [] {
    const OtaDesiredDecision result = decideOtaDesired(
        desiredJson("-1"), 0, "1.1.0");
    REQUIRE(result.decision == OtaDecision::Ignore);
  });
  runTest("acepta version minima 1", [] {
    const OtaDesiredDecision result = decideOtaDesired(
        desiredJson("1"), 0, "1.1.0");
    REQUIRE(result.decision == OtaDecision::Download);
    REQUIRE(result.version == 1);
  });
  runTest("acepta version maxima 2147483647", [] {
    const OtaDesiredDecision result = decideOtaDesired(
        desiredJson("2147483647"), 0, "1.1.0");
    REQUIRE(result.decision == OtaDecision::Download);
    REQUIRE(result.version == 2147483647);
  });
  runTest("ignora version fuera del rango que acepta el backend", [] {
    const OtaDesiredDecision result = decideOtaDesired(
        desiredJson("2147483648"), 0, "1.1.0");
    REQUIRE(result.decision == OtaDecision::Ignore);
    REQUIRE(!result.hasReason);
  });
  runTest("rechaza firmware con solo dos componentes", [] {
    const OtaDesiredDecision result = decideOtaDesired(
        desiredJson("2", "1.2"), 0, "1.1.0");
    requireReason(result, OtaReason::FirmwareInvalid);
  });
  runTest("rechaza firmware con cuatro componentes", [] {
    const OtaDesiredDecision result = decideOtaDesired(
        desiredJson("2", "1.2.3.4"), 0, "1.1.0");
    requireReason(result, OtaReason::FirmwareInvalid);
  });
  runTest("rechaza firmware de tipo no string", [] {
    std::string payload = desiredJson();
    payload.replace(payload.find("\"firmware\":\"1.2.0\""),
                    std::string("\"firmware\":\"1.2.0\"").size(),
                    "\"firmware\":12");
    const OtaDesiredDecision result = decideOtaDesired(payload, 0, "1.1.0");
    requireReason(result, OtaReason::FirmwareInvalid);
  });
  runTest("rechaza SHA-256 con mayúsculas", [] {
    const OtaDesiredDecision result = decideOtaDesired(
        desiredJson("2", "1.2.0", std::string(63, 'a') + "A"),
        0, "1.1.0");
    requireReason(result, OtaReason::HashInvalid);
  });
  runTest("rechaza SHA-256 de 63 caracteres", [] {
    const OtaDesiredDecision result = decideOtaDesired(
        desiredJson("2", "1.2.0", std::string(63, 'a')),
        0, "1.1.0");
    requireReason(result, OtaReason::HashInvalid);
  });
  runTest("rechaza size cero", [] {
    const OtaDesiredDecision result = decideOtaDesired(
        desiredJson("2", "1.2.0", std::string(64, 'a'), "0"),
        0, "1.1.0");
    requireReason(result, OtaReason::SizeInvalid);
  });
  runTest("acepta size minimo 1", [] {
    const OtaDesiredDecision result = decideOtaDesired(
        desiredJson("2", "1.2.0", std::string(64, 'a'), "1"),
        0, "1.1.0");
    REQUIRE(result.decision == OtaDecision::Download);
    REQUIRE(result.size == 1);
  });
  runTest("acepta size maximo 1966080", [] {
    const OtaDesiredDecision result = decideOtaDesired(
        desiredJson("2", "1.2.0", std::string(64, 'a'), "1966080"),
        0, "1.1.0");
    REQUIRE(result.decision == OtaDecision::Download);
    REQUIRE(result.size == 1966080U);
  });
  runTest("rechaza size 1966081", [] {
    const OtaDesiredDecision result = decideOtaDesired(
        desiredJson("2", "1.2.0", std::string(64, 'a'), "1966081"),
        0, "1.1.0");
    requireReason(result, OtaReason::SizeInvalid);
  });
  runTest("rechaza size de tipo no entero", [] {
    const OtaDesiredDecision result = decideOtaDesired(
        desiredJson("2", "1.2.0", std::string(64, 'a'), "1.5"),
        0, "1.1.0");
    requireReason(result, OtaReason::SizeInvalid);
  });
  runTest("ignora version anterior a lastHandledVersion", [] {
    const OtaDesiredDecision result = decideOtaDesired(
        desiredJson("4"), 5, "1.1.0");
    REQUIRE(result.decision == OtaDecision::Ignore);
  });
  runTest("version ya manejada con firmware corriendo vuelve a reportar applied", [] {
    const OtaDesiredDecision result = decideOtaDesired(
        desiredJson("5", "1.2.0"), 5, "1.2.0");
    REQUIRE(result.decision == OtaDecision::RepeatApplied);
  });
  runTest("version ya manejada con otro firmware se ignora", [] {
    const OtaDesiredDecision result = decideOtaDesired(
        desiredJson("5", "1.2.0"), 5, "1.1.0");
    REQUIRE(result.decision == OtaDecision::Ignore);
  });
  runTest("firmware deseado ya corriendo se marca applied", [] {
    const OtaDesiredDecision result = decideOtaDesired(
        desiredJson("6", "1.2.0"), 5, "1.2.0");
    REQUIRE(result.decision == OtaDecision::Applied);
  });
  runTest("firmware distinto inicia descarga", [] {
    const OtaDesiredDecision result = decideOtaDesired(
        desiredJson("6", "1.3.0"), 5, "1.2.0");
    REQUIRE(result.decision == OtaDecision::Download);
  });
  runTest("rechazo validación no reporta cuando version no correlacionable", [] {
    const OtaDesiredDecision result = decideOtaDesired(
        "{\"type\":\"firmware_update\",\"version\":0,\"firmware\":\"bad\","
        "\"sha256\":\"bad\",\"size\":0}",
        0, "1.1.0");
    REQUIRE(result.decision == OtaDecision::Ignore);
    REQUIRE(!result.hasReason);
  });
  runTest("decisión post-reinicio con imagen pendiente y firmware nuevo pide salud", [] {
    REQUIRE(decideOtaBoot(true, "1.2.0", "1.2.0")
            == OtaBootDecision::CheckHealth);
  });
  runTest("decisión post-reinicio sin pendiente y firmware anterior marca rollback", [] {
    REQUIRE(decideOtaBoot(false, "1.1.0", "1.2.0")
            == OtaBootDecision::RollbackFailed);
  });
  runTest("decisión post-reinicio con imagen válida marca applied y limpia", [] {
    REQUIRE(decideOtaBoot(false, "1.2.0", "1.2.0")
            == OtaBootDecision::Applied);
  });
  runTest("imagen pendiente sin pendingFirmware pide salud y marca válida sin reporte", [] {
    REQUIRE(decideOtaBoot(true, "1.2.0", "")
            == OtaBootDecision::CheckHealthAndMarkValidWithoutReport);
  });
  runTest("salud completa requiere y acepta las cuatro condiciones", [] {
    REQUIRE(isOtaHealthy(true, true, true, true));
  });
  runTest("salud rechaza falta de WiFi", [] {
    REQUIRE(!isOtaHealthy(false, true, true, true));
  });
  runTest("salud rechaza enrolamiento distinto de 200", [] {
    REQUIRE(!isOtaHealthy(true, false, true, true));
  });
  runTest("salud rechaza MQTT desconectado", [] {
    REQUIRE(!isOtaHealthy(true, true, false, true));
  });
  runTest("salud rechaza reporte no publicado", [] {
    REQUIRE(!isOtaHealthy(true, true, true, false));
  });
  runTest("verificación no vence antes de cinco minutos", [] {
    REQUIRE(!isOtaVerificationExpired(100, 300099));
  });
  runTest("verificación vence al cumplir cinco minutos", [] {
    REQUIRE(isOtaVerificationExpired(100, 300100));
  });
  runTest("vencimiento de cinco minutos funciona ante desborde de millis", [] {
    const uint32_t started = 0xFFFFFF00U;
    const uint32_t now = started + OTA_VERIFY_TIMEOUT_MS;
    REQUIRE(isOtaVerificationExpired(started, now));
  });
  runTest("Content-Length igual al size se acepta", [] {
    REQUIRE(contentLengthMatches(1966080, 1966080U));
  });
  runTest("Content-Length distinto al size se rechaza", [] {
    REQUIRE(!contentLengthMatches(99, 100U));
  });
  runTest("Content-Length desconocido se rechaza", [] {
    REQUIRE(!contentLengthMatches(-1, 100U));
  });
  runTest("constantes OTA respetan límites del contrato", [] {
    REQUIRE(OTA_MAX_IMAGE_BYTES == 1966080U);
    REQUIRE(OTA_MIN_FREE_HEAP == 40U * 1024U);
    REQUIRE(OTA_VERIFY_TIMEOUT_MS == 5U * 60U * 1000U);
  });

  runTest("reported downloading omite reason y reportedAt", [] {
    const std::string payload = buildOtaReportedPayload(
        7, "1.2.0", "1.1.0", OtaResult::Downloading);
    REQUIRE(payload.find("\"result\":\"downloading\"") != std::string::npos);
    REQUIRE(payload.find("\"reason\"") == std::string::npos);
    REQUIRE(payload.find("reportedAt") == std::string::npos);
  });
  runTest("reported applied omite reason y reportedAt", [] {
    const std::string payload = buildOtaReportedPayload(
        7, "1.2.0", "1.2.0", OtaResult::Applied);
    REQUIRE(payload.find("\"result\":\"applied\"") != std::string::npos);
    REQUIRE(payload.find("\"reason\"") == std::string::npos);
    REQUIRE(payload.find("reportedAt") == std::string::npos);
  });
  runTest("reported rejected o failed sin razón cerrada no se construye", [] {
    REQUIRE(buildOtaReportedPayload(7, "1.2.0", "1.1.0", OtaResult::Rejected).empty());
    REQUIRE(buildOtaReportedPayload(7, "1.2.0", "1.1.0", OtaResult::Failed).empty());
  });
  runTest("reported escapa correctamente firmware y running", [] {
    const std::string payload = buildOtaReportedPayload(
        7, "1.\"2.0", "1.1\\0", OtaResult::Downloading);
    REQUIRE(payload.find("1.\\\"2.0") != std::string::npos);
    REQUIRE(payload.find("1.1\\\\0") != std::string::npos);
  });

  for (const ExpectedReason& expected : kContractReasons) {
    runTest(expected.text, [expected] {
      const std::string payload = buildOtaReportedPayload(
          7, "1.2.0", "1.1.0", expected.reason);
      REQUIRE(!payload.empty());
      REQUIRE(payload.find(std::string("\"reason\":\"") + expected.text + "\"")
              != std::string::npos);
      REQUIRE(payload.find(std::string("\"result\":\"")
                           + otaResultToString(expected.result) + "\"")
              != std::string::npos);
      REQUIRE(std::string(otaReasonToString(expected.reason)).size() <= 200);
      bool inContract = false;
      for (const ExpectedReason& allowed : kContractReasons) {
        if (std::string(otaReasonToString(expected.reason)) == allowed.text) {
          inContract = true;
        }
      }
      REQUIRE(inContract);
      REQUIRE(otaResultForReason(expected.reason) == expected.result);
    });
  }

  std::cout << "SUMMARY: " << passed << " passed, " << failed << " failed\n";
  return failed == 0 ? 0 : 1;
}
