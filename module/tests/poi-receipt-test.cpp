#include "../cpp/poi-receipt.h"

#define CHECK(expr) do { if (!(expr)) return __LINE__; } while (0)
static PoiReceipt receipt;

int main() {
    constexpr long now = 1797778000;
    constexpr long long token = 179777800000000032LL;
    const char *line = "179777800000000032\t41622d37\n";
    CHECK(!receipt.begin(nullptr, token, now));
    CHECK(!receipt.begin(line, token + 1, now));
    CHECK(!receipt.begin(line, token, now - 1));
    CHECK(!receipt.begin(line, token, now + 181));
    CHECK(!receipt.begin("179777800000032\t41\n", 179777800000032LL, now));
    CHECK(!receipt.begin("179777800000000000\t41\n", token - 32, now));
    CHECK(!receipt.begin("179777800000000032\t\n", token, now));
    CHECK(!receipt.begin("179777800000000032\t4a1\n", token, now));
    CHECK(!receipt.begin("179777800000000032\t4G\n", token, now));
    CHECK(!receipt.begin("179777800000000032\t41", token, now));
    CHECK(!receipt.begin("179777800000000032\t41\nX", token, now));
    CHECK(receipt.begin(line, token, now));
    CHECK(receipt.matches("Ab-7", token, now));
    CHECK(!receipt.matches("Ab-7", token + 1, now));
    CHECK(!receipt.matches("Ab-7", token, now + 181));
    CHECK(!receipt.matches("Ab-", token, now));
    CHECK(!receipt.matches("Ab-77", token, now));
    CHECK(!receipt.matches("ab-7", token, now));
    CHECK(!receipt.matches(nullptr, token, now));
    CHECK(receipt.observe(0) == PoiReceipt::None && receipt.level == 0);
    CHECK(receipt.observe(5) == PoiReceipt::None && receipt.level == 0);
    CHECK(receipt.observe(2) == PoiReceipt::Publish && !receipt.force_tsv(2));
    CHECK(receipt.observe(2) == PoiReceipt::None);
    CHECK(receipt.observe(1) == PoiReceipt::Revoke && !receipt.force_tsv(1));
    CHECK(receipt.observe(2) == PoiReceipt::None);
    CHECK(receipt.observe(3) == PoiReceipt::None && receipt.force_tsv(3));
    receipt.positive_written = true;
    CHECK(!receipt.force_tsv(3));
    CHECK(receipt.begin("179777800100000032\t41622d37\n", token + 100000000, now + 1));
    CHECK(receipt.observe(4) == PoiReceipt::Publish && receipt.force_tsv(4));
    receipt.positive_written = true;
    CHECK(receipt.observe(4) == PoiReceipt::None && !receipt.force_tsv(4));
    CHECK(receipt.observe(1) == PoiReceipt::Revoke && !receipt.force_tsv(1));
    CHECK(!receipt.begin("", token, now));
    CHECK(!receipt.matches("Ab-7", token, now));
    return 0;
}
