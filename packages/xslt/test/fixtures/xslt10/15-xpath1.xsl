<?xml version="1.0"?>
<!-- XPath 1.0 rules: a node-set's first node as a string or number, comparisons with node-sets and booleans, arithmetic on strings, and rounding. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
    xmlns:dc="http://purl.org/dc/elements/1.1/" exclude-result-prefixes="dc">
  <xsl:output method="xml" omit-xml-declaration="yes"/>
  <xsl:template match="/catalog">
    <out>
      <v n="1"><xsl:value-of select="string(book/dc:title)"/></v>
      <v n="2"><xsl:value-of select="book/price + 1"/></v>
      <v n="3"><xsl:value-of select="book/price &gt; 20"/></v>
      <v n="4"><xsl:value-of select="book/price = 7.2"/></v>
      <v n="5"><xsl:value-of select="book/price != 7.2"/></v>
      <v n="6"><xsl:value-of select="book/year = '1965'"/></v>
      <v n="7"><xsl:value-of select="count(book) = '6'"/></v>
      <v n="8"><xsl:value-of select="book/tags = true()"/></v>
      <v n="9"><xsl:value-of select="nothing = false()"/></v>
      <v n="10"><xsl:value-of select="'10' &lt; '9'"/></v>
      <v n="11"><xsl:value-of select="'abc' &lt; 'abd'"/></v>
      <v n="12"><xsl:value-of select="number('abc')"/></v>
      <v n="13"><xsl:value-of select="1 div 0"/></v>
      <v n="14"><xsl:value-of select="-1 div 0"/></v>
      <v n="15"><xsl:value-of select="0 div 0 = 0 div 0"/></v>
      <v n="16"><xsl:value-of select="concat(round(2.5), ' ', round(-2.5), ' ', round(-0.4), ' ', floor(-1.5), ' ', ceiling(1.2))"/></v>
      <v n="17"><xsl:value-of select="concat(substring('12345', 1.5, 2.6), '|', substring('12345', 0, 3), '|', substring('12345', 0 div 0, 3), '|', substring('12345', -42, 1 div 0))"/></v>
      <v n="18"><xsl:value-of select="concat(boolean('false'), ' ', boolean(''), ' ', boolean(0), ' ', boolean(book), ' ', number(true()), ' ', string(false()))"/></v>
      <v n="19"><xsl:value-of select="concat(string(1.0), ' ', string(0.1 + 0.2), ' ', string(1e3), ' ', 2 * '3', ' ', '4' - 1, ' ', 7 mod 3, ' ', -7 mod 3)"/></v>
      <v n="20"><xsl:value-of select="sum(book/year) div count(book)"/></v>
      <v n="21"><xsl:value-of select="concat(string-length(book/dc:title), ' ', normalize-space('  a   b  '), ' ', translate('banana', 'an', 'AN'), ' ', starts-with(book/author, 'Frank'))"/></v>
      <v n="22"><xsl:value-of select="book[price &gt; 9][2]/@id"/></v>
      <v n="23"><xsl:value-of select="book[3 &lt; position()][1]/@id"/></v>
      <v n="24"><xsl:value-of select="count(book[not(number(price) = number(price))])"/></v>
      <v n="25"><xsl:value-of select="book[@lang = 'de']/author[last()]"/></v>
      <v n="26"><xsl:value-of select="substring-before('2024-03-01', '-') * 1 + 1"/></v>
      <v n="27"><xsl:value-of select="book/@id = 'b4' and book/@id = 'b9' or 1 = 1"/></v>
      <v n="28"><xsl:value-of select="10 - book[1]/price * 2"/></v>
    </out>
  </xsl:template>
</xsl:stylesheet>
