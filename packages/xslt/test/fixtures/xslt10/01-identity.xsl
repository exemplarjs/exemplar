<?xml version="1.0"?>
<!-- The identity transform, with exceptions: years dropped, the price currency renamed, tags left out when empty. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="xml" omit-xml-declaration="yes"/>
  <xsl:template match="@*|node()">
    <xsl:copy>
      <xsl:apply-templates select="@*|node()"/>
    </xsl:copy>
  </xsl:template>
  <xsl:template match="year"/>
  <xsl:template match="tags[not(normalize-space())]"/>
  <xsl:template match="price/@currency">
    <xsl:attribute name="cur">
      <xsl:value-of select="translate(., 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')"/>
    </xsl:attribute>
  </xsl:template>
</xsl:stylesheet>
