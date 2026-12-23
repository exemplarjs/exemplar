<?xml version="1.0"?>
<!-- A lookup table held in the stylesheet itself and read with document(''), a common XSLT 1.0 idiom. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
    xmlns:my="urn:lookup" xmlns:dc="http://purl.org/dc/elements/1.1/" exclude-result-prefixes="my dc">
  <xsl:output method="xml" omit-xml-declaration="yes"/>
  <my:genres>
    <my:genre code="fiction">Novels</my:genre>
    <my:genre code="science">Popular science</my:genre>
  </my:genres>
  <xsl:variable name="genres" select="document('')/*/my:genres/my:genre"/>
  <xsl:template match="/catalog">
    <out>
      <xsl:for-each select="book">
        <xsl:variable name="code" select="@genre"/>
        <xsl:variable name="label" select="$genres[@code = $code]"/>
        <book title="{dc:title}">
          <xsl:choose>
            <xsl:when test="$label"><xsl:value-of select="$label"/></xsl:when>
            <xsl:otherwise>(<xsl:value-of select="$code"/>)</xsl:otherwise>
          </xsl:choose>
        </book>
      </xsl:for-each>
    </out>
  </xsl:template>
</xsl:stylesheet>
